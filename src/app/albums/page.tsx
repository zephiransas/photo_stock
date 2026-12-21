import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { getAlbums } from "@/lib/photos";

export const metadata: Metadata = { title: "アルバム" };

async function AlbumList() {
  await connection();
  const albums = await getAlbums();
  if (albums.length === 0) {
    return <p className="py-16 text-center text-neutral-500">アルバムがありません</p>;
  }
  return (
    <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
      {albums.map((album) => (
        <li key={album.id}>
          <Link href={`/albums/${album.id}`} className="group block">
            <div className="aspect-square overflow-hidden bg-neutral-200 dark:bg-neutral-800">
              {album.cover && (
                // eslint-disable-next-line @next/next/no-img-element -- 縮小版は CDN から直接配信する
                <img
                  src={album.cover.src}
                  srcSet={album.cover.srcSet}
                  sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover transition-transform group-hover:scale-105"
                />
              )}
            </div>
            <h2 className="mt-2 font-medium group-hover:underline">{album.title}</h2>
            <p className="text-sm text-neutral-500">{album.photoCount} 枚</p>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function AlbumsPage() {
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">アルバム</h1>
      <Suspense fallback={<p className="text-neutral-500">読み込み中…</p>}>
        <AlbumList />
      </Suspense>
    </>
  );
}
