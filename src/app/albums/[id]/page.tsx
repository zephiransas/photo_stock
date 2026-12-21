import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PhotoGrid } from "@/components/PhotoGrid";
import { GridSkeleton } from "@/components/GridSkeleton";
import { getAlbum, getAlbumPage } from "@/lib/photos";

export async function generateMetadata({ params }: PageProps<"/albums/[id]">): Promise<Metadata> {
  const { id } = await params;
  const album = await getAlbum(id);
  return album ? { title: album.title, description: album.description || undefined } : {};
}

async function Album({ params }: Pick<PageProps<"/albums/[id]">, "params">) {
  const { id } = await params;
  const [album, page] = await Promise.all([getAlbum(id), getAlbumPage(id, null)]);
  if (!album) notFound();

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold">{album.title}</h1>
        <p className="mt-1 text-sm text-neutral-500">{album.photoCount} 枚</p>
        {album.description && (
          <p className="mt-3 max-w-3xl whitespace-pre-line text-neutral-700 dark:text-neutral-300">
            {album.description}
          </p>
        )}
      </div>
      <PhotoGrid initial={page} endpoint={`/api/albums/${album.id}/photos`} />
    </>
  );
}

export default function AlbumPage({ params }: PageProps<"/albums/[id]">) {
  return (
    <Suspense fallback={<GridSkeleton />}>
      <Album params={params} />
    </Suspense>
  );
}
