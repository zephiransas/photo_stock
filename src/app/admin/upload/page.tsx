import type { Metadata } from "next";
import { Suspense } from "react";
import { Uploader } from "@/components/admin/Uploader";
import { requireAdmin } from "@/lib/admin/auth";
import { listAllAlbums } from "@/lib/admin/db";
import { logout } from "../actions";

export const metadata: Metadata = { title: "写真のアップロード" };

async function UploadScreen() {
  const admin = await requireAdmin();
  const albums = await listAllAlbums();
  return (
    <>
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">写真のアップロード</h1>
        <form action={logout} className="flex items-center gap-3 text-sm text-neutral-500">
          <span className="hidden sm:inline">{admin.email}</span>
          <button type="submit" className="underline hover:text-neutral-800 dark:hover:text-neutral-200">
            ログアウト
          </button>
        </form>
      </div>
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
