import { NextResponse, type NextRequest } from "next/server";
import { getAlbumPage } from "@/lib/photos";

// アルバム内の写真の続き(無限スクロール用)
export async function GET(request: NextRequest, { params }: RouteContext<"/api/albums/[id]/photos">) {
  const { id } = await params;
  const cursor = request.nextUrl.searchParams.get("cursor");
  const page = await getAlbumPage(id, cursor);
  return NextResponse.json(page, {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
