import { randomUUID } from "node:crypto";
import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { getAdmin } from "@/lib/admin/auth";
import { serviceClient } from "@/lib/admin/db";
import { processImage } from "@/lib/image-processing";
import { isUuid } from "@/lib/photos";
import { createStorageFromEnv, type PhotoStorage } from "@/lib/storage";
import { MAX_UPLOAD_BYTES } from "@/lib/upload";

// 写真 1 枚のアップロード。画面からは 1 枚ずつ順番に送る(サーバーのメモリを節約するため)

// sharp が判定した形式 → 元画像の拡張子
const EXTENSIONS: Record<string, string> = {
  jpeg: "jpg",
  png: "png",
  webp: "webp",
  tiff: "tif",
  gif: "gif",
  heif: "avif", // AVIF は sharp では heif として判定される(HEIC は sharp の標準ビルドでは読めない)
};

let storage: PhotoStorage | null = null;

function error(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: NextRequest) {
  if (!(await getAdmin())) return error(401, "ログインし直してください");

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_UPLOAD_BYTES + 1024 * 1024) return error(413, "ファイルが大きすぎます(100MB まで)");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return error(400, "送信内容を読み取れません");
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return error(400, "ファイルがありません");
  if (file.size > MAX_UPLOAD_BYTES) return error(413, "ファイルが大きすぎます(100MB まで)");

  const title = String(form.get("title") ?? "").trim().slice(0, 200);
  const isPublic = form.get("visibility") !== "private";
  const albumId = String(form.get("albumId") ?? "");
  if (albumId && !isUuid(albumId)) return error(400, "アルバムの指定が正しくありません");

  const buffer = Buffer.from(await file.arrayBuffer());
  let processed;
  try {
    processed = await processImage(buffer);
  } catch {
    return error(415, "画像として読み込めません(HEIC は未対応です。JPEG で書き出してください)");
  }
  const ext = EXTENSIONS[processed.format];
  if (!ext) return error(415, `この形式には対応していません: ${processed.format}`);

  const id = randomUUID();
  try {
    storage ??= createStorageFromEnv();
    await storage.putPhoto(id, isPublic, { body: buffer, ext }, processed.variants);
  } catch (e) {
    console.error("upload failed", e);
    return error(502, "画像の保存に失敗しました");
  }

  const db = serviceClient();
  const { error: insertError } = await db.from("photos").insert({
    id,
    title,
    taken_at: processed.takenAt,
    posted_at: new Date().toISOString(),
    width: processed.width,
    height: processed.height,
    exif: processed.exif,
    is_public: isPublic,
  });
  if (insertError) {
    console.error("insert failed", insertError);
    return error(500, `写真の登録に失敗しました: ${insertError.message}`);
  }

  let albumError: string | null = null;
  if (albumId) {
    const { error: e } = await db.rpc("append_photo_to_album", { p_album_id: albumId, p_photo_id: id });
    if (e) albumError = `アルバムへの追加に失敗しました: ${e.message}`;
  }

  revalidateTag("photos", { expire: 0 });
  return NextResponse.json({ id, isPublic, albumError });
}
