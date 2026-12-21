"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { createAlbum } from "@/app/admin/actions";
import type { AlbumOption } from "@/lib/admin/db";
import { ACCEPTED_EXTENSIONS, ACCEPTED_TYPES, MAX_UPLOAD_BYTES } from "@/lib/upload";

type Status = "queued" | "uploading" | "processing" | "done" | "error";

type Item = {
  key: string;
  file: File;
  previewUrl: string;
  title: string;
  status: Status;
  progress: number; // 0〜1(送信の進み具合)
  error?: string;
  photoId?: string;
  isPublic?: boolean;
};

type UploadResult = { id: string; isPublic: boolean; albumError: string | null };

const NEW_ALBUM = "__new__";

function isAccepted(file: File) {
  const name = file.name.toLowerCase();
  return ACCEPTED_TYPES.includes(file.type) || ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext));
}

function formatSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.ceil(bytes / 1024)}KB`;
}

// fetch では送信の進み具合が取れないので XMLHttpRequest を使う
function uploadOne(
  form: FormData,
  onProgress: (ratio: number) => void,
  onSent: () => void,
): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/admin/photos");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.upload.onload = onSent;
    xhr.onload = () => {
      const body = xhr.response as (UploadResult & { error?: string }) | null;
      if (xhr.status >= 200 && xhr.status < 300 && body?.id) resolve(body);
      else reject(new Error(body?.error ?? `アップロードに失敗しました(${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("通信エラーが発生しました"));
    xhr.send(form);
  });
}

export function Uploader({ albums: initialAlbums }: { albums: AlbumOption[] }) {
  const [items, setItems] = useState<Item[]>([]);
  const [albums, setAlbums] = useState(initialAlbums);
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [albumId, setAlbumId] = useState("");
  const [newAlbumTitle, setNewAlbumTitle] = useState("");
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // 非同期の処理(start)から最新の一覧を参照するため
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const update = useCallback((key: string, patch: Partial<Item>) => {
    setItems((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }, []);

  const addFiles = useCallback((files: Iterable<File>) => {
    const added: Item[] = [];
    const rejected: string[] = [];
    for (const file of files) {
      if (!isAccepted(file)) rejected.push(`${file.name}(対応していない形式です。HEIC は JPEG で書き出してください)`);
      else if (file.size > MAX_UPLOAD_BYTES) rejected.push(`${file.name}(100MB を超えています)`);
      else
        added.push({
          key: crypto.randomUUID(),
          file,
          previewUrl: URL.createObjectURL(file),
          title: "",
          status: "queued",
          progress: 0,
        });
    }
    setItems((prev) => [...prev, ...added]);
    setNotice(rejected.length > 0 ? `追加できなかったファイル: ${rejected.join("、")}` : null);
  }, []);

  // ドロップ先を外れたときにブラウザがファイルを開いてしまわないようにする
  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);

  // アップロード中にページを離れようとしたら確認する
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  // プレビュー用の URL を解放する
  useEffect(() => () => itemsRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl)), []);

  function remove(key: string) {
    setItems((prev) => {
      const target = prev.find((item) => item.key === key);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.key !== key);
    });
  }

  function clearDone() {
    setItems((prev) => {
      prev.filter((i) => i.status === "done").forEach((i) => URL.revokeObjectURL(i.previewUrl));
      return prev.filter((i) => i.status !== "done");
    });
  }

  async function start() {
    const targets = itemsRef.current.filter((i) => i.status === "queued" || i.status === "error");
    if (targets.length === 0) return;
    setRunning(true);
    setNotice(null);
    try {
      let targetAlbumId = albumId;
      if (albumId === NEW_ALBUM) {
        const result = await createAlbum(newAlbumTitle);
        if (!result.ok) {
          setNotice(result.error);
          return;
        }
        setAlbums((prev) => [result.album, ...prev]);
        setAlbumId(result.album.id);
        setNewAlbumTitle("");
        targetAlbumId = result.album.id;
      }

      // 1 枚ずつ順番に送る(サーバーのメモリを節約し、アルバム内の並び順も選んだ順に保つ)
      for (const target of targets) {
        const current = itemsRef.current.find((i) => i.key === target.key);
        if (!current) continue; // 途中で一覧から外されたもの
        update(target.key, { status: "uploading", progress: 0, error: undefined });
        const form = new FormData();
        form.set("file", current.file);
        form.set("title", current.title);
        form.set("visibility", visibility);
        if (targetAlbumId) form.set("albumId", targetAlbumId);
        try {
          const result = await uploadOne(
            form,
            (progress) => update(target.key, { progress }),
            () => update(target.key, { status: "processing", progress: 1 }),
          );
          update(target.key, {
            status: "done",
            photoId: result.id,
            isPublic: result.isPublic,
            error: result.albumError ?? undefined,
          });
        } catch (e) {
          update(target.key, { status: "error", error: e instanceof Error ? e.message : String(e) });
        }
      }
    } finally {
      setRunning(false);
    }
  }

  const pendingCount = items.filter((i) => i.status === "queued" || i.status === "error").length;
  const doneCount = items.filter((i) => i.status === "done").length;
  const canStart = !running && pendingCount > 0 && (albumId !== NEW_ALBUM || newAlbumTitle.trim() !== "");

  return (
    <div className="space-y-6">
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles(e.dataTransfer.files);
        }}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-14 text-center transition-colors ${
          dragging
            ? "border-blue-500 bg-blue-50 dark:bg-blue-950/40"
            : "border-neutral-300 hover:border-neutral-400 dark:border-neutral-700"
        }`}
      >
        <p className="text-lg font-medium">ここに写真をドラッグ&ドロップ</p>
        <p className="mt-1 text-sm text-neutral-500">
          またはクリックして選択(複数可・JPEG / PNG / WebP / TIFF / AVIF、1 枚 100MB まで)
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={[...ACCEPTED_TYPES, ...ACCEPTED_EXTENSIONS].join(",")}
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {notice && (
        <p className="rounded border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          {notice}
        </p>
      )}

      <fieldset
        disabled={running}
        className="grid gap-4 rounded-lg border border-neutral-200 p-4 sm:grid-cols-2 dark:border-neutral-800"
      >
        <div>
          <span className="text-sm text-neutral-600 dark:text-neutral-400">公開設定</span>
          <div className="mt-2 flex gap-4">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="visibility"
                checked={visibility === "public"}
                onChange={() => setVisibility("public")}
              />
              公開
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="visibility"
                checked={visibility === "private"}
                onChange={() => setVisibility("private")}
              />
              非公開
            </label>
          </div>
        </div>
        <div>
          <label className="block">
            <span className="text-sm text-neutral-600 dark:text-neutral-400">アルバムに追加</span>
            <select
              value={albumId}
              onChange={(e) => setAlbumId(e.target.value)}
              className="mt-1 block w-full rounded border border-neutral-300 bg-transparent px-2 py-1.5 dark:border-neutral-700"
            >
              <option value="">追加しない</option>
              <option value={NEW_ALBUM}>+ 新しいアルバムを作る…</option>
              {albums.map((album) => (
                <option key={album.id} value={album.id}>
                  {album.title}
                </option>
              ))}
            </select>
          </label>
          {albumId === NEW_ALBUM && (
            <input
              value={newAlbumTitle}
              onChange={(e) => setNewAlbumTitle(e.target.value)}
              placeholder="新しいアルバムの名前"
              className="mt-2 block w-full rounded border border-neutral-300 bg-transparent px-2 py-1.5 dark:border-neutral-700"
            />
          )}
        </div>
      </fieldset>

      {items.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {items.length} 枚(完了 {doneCount} 枚)
            </p>
            <div className="flex gap-3">
              {doneCount > 0 && !running && (
                <button
                  type="button"
                  onClick={clearDone}
                  className="rounded border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                >
                  完了したものを一覧から消す
                </button>
              )}
              <button
                type="button"
                onClick={() => void start()}
                disabled={!canStart}
                className="rounded bg-neutral-900 px-4 py-1.5 text-sm text-white hover:bg-neutral-700 disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
              >
                {running ? "アップロード中…" : `${pendingCount} 枚をアップロード`}
              </button>
            </div>
          </div>

          <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
            {items.map((item) => (
              <li key={item.key} className="flex items-center gap-4 p-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- 手元のファイルのプレビュー */}
                <img
                  src={item.previewUrl}
                  alt=""
                  decoding="async"
                  loading="lazy"
                  className="h-16 w-16 shrink-0 rounded object-cover"
                />
                <div className="min-w-0 flex-1">
                  <input
                    value={item.title}
                    onChange={(e) => update(item.key, { title: e.target.value })}
                    disabled={item.status !== "queued" && item.status !== "error"}
                    placeholder="タイトル(省略可)"
                    aria-label={`${item.file.name} のタイトル`}
                    className="block w-full rounded border border-transparent bg-transparent px-2 py-1 hover:border-neutral-300 focus:border-neutral-400 disabled:hover:border-transparent dark:hover:border-neutral-700"
                  />
                  <p className="truncate px-2 text-xs text-neutral-500">
                    {item.file.name}・{formatSize(item.file.size)}
                  </p>
                  {item.status === "uploading" && (
                    <div className="mx-2 mt-1 h-1 overflow-hidden rounded bg-neutral-200 dark:bg-neutral-800">
                      <div className="h-full bg-blue-500" style={{ width: `${Math.round(item.progress * 100)}%` }} />
                    </div>
                  )}
                  {item.error && <p className="px-2 text-xs text-red-600">{item.error}</p>}
                </div>
                <div className="w-28 shrink-0 text-right text-sm">
                  {item.status === "error" && <p className="text-red-600">失敗</p>}
                  {(item.status === "queued" || item.status === "error") && (
                    <button
                      type="button"
                      onClick={() => remove(item.key)}
                      disabled={running}
                      className="text-neutral-500 underline hover:text-neutral-800 disabled:opacity-40 dark:hover:text-neutral-200"
                    >
                      取り消す
                    </button>
                  )}
                  {item.status === "uploading" && (
                    <span className="text-neutral-500">送信中 {Math.round(item.progress * 100)}%</span>
                  )}
                  {item.status === "processing" && <span className="text-neutral-500">処理中…</span>}
                  {item.status === "done" &&
                    (item.isPublic ? (
                      <Link href={`/photos/${item.photoId}`} target="_blank" className="text-green-700 underline">
                        完了・表示
                      </Link>
                    ) : (
                      <span className="text-green-700">完了(非公開)</span>
                    ))}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
