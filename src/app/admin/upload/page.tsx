import type { Metadata } from "next";
import { Suspense } from "react";
import { Uploader } from "@/components/admin/Uploader";
import { requireAdmin } from "@/lib/admin/auth";
import { listAllAlbums } from "@/lib/admin/db";

export const metadata: Metadata = { title: "写真のアップロード" };

async function UploadScreen() {
  await requireAdmin();
  const albums = await listAllAlbums();
  return (
    <>
      {/* ログアウトはヘッダー(src/components/AdminMenu.tsx) */}
      <h1 className="mb-6 text-2xl font-semibold">写真のアップロード</h1>
      <Uploader albums={albums} />
    </>
  );
}

export default function UploadPage() {
  return (
    <Suspense fallback={<p className="text-neutral-500">読み込み中…</p>}>
      <UploadScreen />
    </Suspense>
  );
}
