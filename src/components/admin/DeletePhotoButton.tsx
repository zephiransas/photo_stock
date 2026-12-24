"use client";

import { useState, useTransition } from "react";
import { deletePhoto } from "@/app/admin/actions";

// 写真詳細ページの削除ボタン(管理者だけに表示)。押すと確認を出し、もう一度押すと削除する。
// アルバムから開いているとき(albumId)は、消した後もアルバムの中の次の写真へ移る
export function DeletePhotoButton({ photoId, albumId }: { photoId: string; albumId: string | null }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onDelete() {
    setError(null);
    startTransition(async () => {
      // 成功するとサーバー側で次の写真へリダイレクトするので、戻ってくるのは失敗したときだけ
      const result = await deletePhoto(photoId, albumId);
      if (result?.error) setError(result.error);
    });
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/40"
      >
        この写真を削除
      </button>
    );
  }

  return (
    <div
      role="alertdialog"
      aria-labelledby="delete-photo-title"
      className="rounded border border-red-300 bg-red-50 p-3 text-sm dark:border-red-900 dark:bg-red-950/40"
    >
      <p id="delete-photo-title" className="font-medium text-red-800 dark:text-red-300">
        この写真を削除しますか?
      </p>
      <p className="mt-1 text-red-800/80 dark:text-red-300/80">
        画像とアルバムへの登録も消えます。サイトからは元に戻せません。
      </p>
      {error && <p className="mt-2 text-red-700 dark:text-red-400">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={onDelete}
          disabled={pending}
          autoFocus
          className="rounded bg-red-600 px-3 py-1.5 text-white hover:bg-red-700 disabled:opacity-50"
        >
          {pending ? "削除中…" : "削除する"}
        </button>
        <button
          type="button"
          onClick={() => {
            setConfirming(false);
            setError(null);
          }}
          disabled={pending}
          className="rounded border border-neutral-300 px-3 py-1.5 hover:bg-white disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          キャンセル
        </button>
      </div>
    </div>
  );
}
