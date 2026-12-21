import { Suspense } from "react";
import { connection } from "next/server";
import { PhotoGrid } from "@/components/PhotoGrid";
import { GridSkeleton } from "@/components/GridSkeleton";
import { getStreamPage } from "@/lib/photos";

async function Stream() {
  // ビルド時ではなくリクエスト時に描画する(データ自体は getStreamPage 側で 1 時間キャッシュ)
  await connection();
  const page = await getStreamPage(null);
  return <PhotoGrid initial={page} endpoint="/api/stream" />;
}

export default function Home() {
  return (
    <>
      <h1 className="sr-only">フォトストリーム</h1>
      <Suspense fallback={<GridSkeleton />}>
        <Stream />
      </Suspense>
    </>
  );
}
