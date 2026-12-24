import { NextResponse, type NextRequest } from "next/server";
import { getAdminIfSignedIn } from "@/lib/admin/auth";
import { getAlbumPageForAdmin } from "@/lib/admin/photos";
import { getAlbumPage } from "@/lib/photos";

// アルバム内の写真の続き(無限スクロール用)
export async function GET(request: NextRequest, { params }: RouteContext<"/api/albums/[id]/photos">) {
  const { id } = await params;
  const cursor = request.nextUrl.searchParams.get("cursor");

  // 管理者には非公開写真も返す。署名付き URL を含むので、どこにもキャッシュさせない
  if (await getAdminIfSignedIn()) {
    const page = await getAlbumPageForAdmin(id, cursor);
    return NextResponse.json(page, { headers: { "Cache-Control": "private, no-store" } });
  }

  const page = await getAlbumPage(id, cursor);
  return NextResponse.json(page, {
    headers: { "Cache-Control": "public, max-age=300", Vary: "Cookie" },
  });
}
