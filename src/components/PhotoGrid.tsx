"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Page, PhotoCard } from "@/lib/photos";

// 行の高さを揃えて横幅いっぱいに並べるレイアウト(Flickr のフォトストリームのような見た目)。
// 各写真の flex-grow と flex-basis を縦横比に比例させるだけで、JS で幅を計算しない。
// 行の高さは CSS 変数 --row-h(スマホ 110px / それ以外 220px)。
const MAX_ROW_HEIGHT = 220;

type Props = {
  initial: Page;
  endpoint: string; // 続きを読み込む API(?cursor= を付けて呼ぶ)
  albumId?: string; // アルバムの中の写真なら、詳細ページでアルバムの順に前後へ移れるよう ?album= を付ける
};

export function PhotoGrid({ initial, endpoint, albumId }: Props) {
  const [photos, setPhotos] = useState<PhotoCard[]>(initial.photos);
  const [cursor, setCursor] = useState<string | null>(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);

  const loadMore = useCallback(async () => {
    if (!cursor || loading) return;
    setLoading(true);
    setFailed(false);
    try {
      const res = await fetch(`${endpoint}?cursor=${encodeURIComponent(cursor)}`);
      if (!res.ok) throw new Error(String(res.status));
      const page = (await res.json()) as Page;
      setPhotos((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...page.photos.filter((p) => !seen.has(p.id))];
      });
      setCursor(page.nextCursor);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [cursor, endpoint, loading]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !cursor || failed) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: "800px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [cursor, failed, loadMore]);

  if (photos.length === 0) {
    return <p className="py-16 text-center text-neutral-500">写真がありません</p>;
  }

  return (
    <div>
      <div className="flex flex-wrap gap-1 [--row-h:110px] sm:[--row-h:220px]">
        {photos.map((photo) => {
          const ratio = photo.width / photo.height;
          return (
            <Link
              key={photo.id}
              href={albumId ? `/photos/${photo.id}?album=${albumId}` : `/photos/${photo.id}`}
              prefetch={false}
              className="relative block overflow-hidden bg-neutral-200 dark:bg-neutral-800"
              style={{ flexGrow: ratio, flexBasis: `calc(${ratio} * var(--row-h))` }}
            >
              <span className="block" style={{ paddingBottom: `${100 / ratio}%` }} />
              {/* eslint-disable-next-line @next/next/no-img-element -- 縮小版は CDN から直接配信する */}
              <img
                src={photo.src}
                srcSet={photo.srcSet}
                sizes={`${Math.round(ratio * MAX_ROW_HEIGHT * 1.5)}px`}
                alt={photo.title}
                loading="lazy"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover transition-opacity hover:opacity-90"
              />
            </Link>
          );
        })}
        {/* 最終行が横に引き伸ばされすぎないようにする */}
        <div style={{ flexGrow: 10, flexBasis: 0 }} aria-hidden />
      </div>

      <div ref={sentinel} className="py-8 text-center text-sm text-neutral-500">
        {loading && "読み込み中…"}
        {failed && (
          <button
            type="button"
            onClick={() => void loadMore()}
            className="rounded border border-neutral-400 px-4 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            読み込みに失敗しました。再試行
          </button>
        )}
      </div>
    </div>
  );
}
