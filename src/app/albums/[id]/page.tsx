import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PhotoGrid } from "@/components/PhotoGrid";
import { GridSkeleton } from "@/components/GridSkeleton";
import { PrivateBadge } from "@/components/PrivateBadge";
import { getAdminIfSignedIn } from "@/lib/admin/auth";
import { getAlbumForAdmin, getAlbumPageForAdmin } from "@/lib/admin/photos";
import { getAlbum, getAlbumPage } from "@/lib/photos";

export async function generateMetadata({ params }: PageProps<"/albums/[id]">): Promise<Metadata> {
  const { id } = await params;
  const album = await getAlbum(id);
  return album ? { title: album.title, description: album.description || undefined } : {};
}

async function loadAlbum(id: string) {
  // 管理者には非公開写真も含めて見せる(非公開写真だけのアルバムも開ける)
  const admin = await getAdminIfSignedIn();
  if (admin) {
    const [album, page] = await Promise.all([getAlbumForAdmin(id), getAlbumPageForAdmin(id, null)]);
    return { album, page };
  }
  const [album, page] = await Promise.all([getAlbum(id), getAlbumPage(id, null)]);
  return { album: album && { ...album, isPrivate: false }, page };
}

async function Album({ params }: Pick<PageProps<"/albums/[id]">, "params">) {
  const { id } = await params;
  const { album, page } = await loadAlbum(id);
  if (!album) notFound();

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold">{album.title}</h1>
        <p className="mt-1 text-sm text-neutral-500">
          {album.photoCount} 枚
          {album.isPrivate && <PrivateBadge className="ml-2" />}
        </p>
        {album.description && (
          <p className="mt-3 max-w-3xl whitespace-pre-line text-neutral-700 dark:text-neutral-300">
            {album.description}
          </p>
        )}
      </div>
      <PhotoGrid initial={page} endpoint={`/api/albums/${album.id}/photos`} albumId={album.id} />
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
