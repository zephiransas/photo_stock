import { NextResponse, type NextRequest } from "next/server";
import { getStreamPage } from "@/lib/photos";

// フォトストリームの続き(無限スクロール用)
export async function GET(request: NextRequest) {
  const cursor = request.nextUrl.searchParams.get("cursor");
  const page = await getStreamPage(cursor);
  return NextResponse.json(page, {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
