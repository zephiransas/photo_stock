/**
 * Flickr の「Your Flickr Data」エクスポートを取り込むスクリプト。
 *
 *   pnpm import:flickr --export-dir ~/flickr-export --dry-run   # 突き合わせ結果の確認だけ
 *   pnpm import:flickr --export-dir ~/flickr-export             # 取り込み
 *
 * エクスポートの zip はすべて同じフォルダに展開しておく(サブフォルダは問わない)。
 * 写真ごとに次を行う:
 *   1. 元画像を非公開バケットへ保存
 *   2. 長辺 640 / 1280 / 2048px の WebP を生成(メタデータは付けないので GPS も残らない)
 *      公開写真は公開バケット、非公開写真は非公開バケットへ保存
 *   3. Supabase の photos に登録
 * 最後にアルバムを登録する。
 *
 * ID は Flickr の ID から決まった値を作るので、途中で止まっても再実行すれば続きから処理する。
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { PutObjectCommand, S3Client, type StorageClass } from "@aws-sdk/client-s3";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import exifr from "exifr";
import sharp from "sharp";
import { VARIANT_SIZES, originalKey, variantKey } from "../src/lib/images";

// ---------------------------------------------------------------------------
// 引数・環境変数
// ---------------------------------------------------------------------------
const { values: args } = parseArgs({
  options: {
    "export-dir": { type: "string" },
    "dry-run": { type: "boolean", default: false },
    concurrency: { type: "string", default: "4" },
    limit: { type: "string" },
    "env-file": { type: "string", default: ".env.local" },
  },
});

if (!args["export-dir"]) {
  console.error("使い方: pnpm import:flickr --export-dir <展開したフォルダ> [--dry-run] [--concurrency 4] [--limit 10]");
  process.exit(1);
}
const exportDir = path.resolve(args["export-dir"].replace(/^~/, process.env.HOME ?? "~"));
const dryRun = args["dry-run"];
const concurrency = Math.max(1, Number(args.concurrency));
const limit = args.limit ? Number(args.limit) : Infinity;

if (existsSync(args["env-file"])) process.loadEnvFile(args["env-file"]);

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`環境変数 ${name} が設定されていません`);
  return value;
}

// ---------------------------------------------------------------------------
// Flickr エクスポートの読み込み
// ---------------------------------------------------------------------------
type FlickrPhoto = {
  id: string;
  name?: string;
  description?: string;
  date_taken?: string;
  date_imported?: string;
  privacy?: string;
  tags?: { tag: string }[];
};

type FlickrAlbum = {
  id: string;
  title?: string;
  description?: string;
  cover_photo?: string;
  photos?: string[];
};

const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".tif", ".tiff", ".avif", ".heic", ".heif"]);
const VIDEO_EXTS = new Set([".mp4", ".mov", ".avi", ".m4v", ".3gp", ".mpg", ".mpeg", ".wmv", ".mts"]);

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((e) => {
      if (e.name.startsWith(".")) return [];
      const full = path.join(dir, e.name);
      return e.isDirectory() ? walk(full) : [full];
    }),
  );
  return files.flat();
}

// Flickr の説明文には HTML が含まれることがあるので、プレーンテキストにする
function toPlainText(html: string | undefined): string {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gi, (_, href: string, text: string) =>
      text === href ? href : `${text} (${href})`,
    )
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

// "2019-05-04 12:34:56" → タイムゾーンなしの "2019-05-04T12:34:56"
function parseLocalDate(value: string | undefined): string | null {
  if (!value || value.startsWith("0000")) return null;
  const m = value.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/);
  return m ? `${m[1]}T${m[2]}` : null;
}

// 投稿日時。UNIX 秒、または "YYYY-MM-DD HH:MM:SS"(UTC とみなす)に対応
function parseUtcDate(value: string | undefined): string | null {
  if (!value) return null;
  if (/^\d+$/.test(value)) return new Date(Number(value) * 1000).toISOString();
  const local = parseLocalDate(value);
  return local ? new Date(`${local}Z`).toISOString() : null;
}

// Flickr ID から常に同じ UUID を作る(UUID v5 形式)。再実行しても同じキーに上書きされる。
function stableUuid(kind: "photo" | "album", flickrId: string): string {
  const hash = createHash("sha1").update(`flickr:${kind}:${flickrId}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function loadExport() {
  const files = await walk(exportDir);
  const photos = new Map<string, FlickrPhoto>();
  let albums: FlickrAlbum[] = [];

  for (const file of files) {
    const base = path.basename(file);
    if (/^photo_\d+\.json$/.test(base)) {
      const meta = JSON.parse(await readFile(file, "utf8")) as FlickrPhoto;
      photos.set(String(meta.id), meta);
    } else if (base === "albums.json") {
      const json = JSON.parse(await readFile(file, "utf8")) as { albums?: FlickrAlbum[] };
      albums = json.albums ?? [];
    }
  }

  // 画像ファイル名には Flickr の ID が含まれる(例: "sunset_12345678901_o.jpg")。
  // ファイル名中の数字のうち、メタデータに存在する ID と一致するものを採用する。
  const media = new Map<string, string>();
  const videos = new Set<string>();
  const unmatched: string[] = [];
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!IMAGE_EXTS.has(ext) && !VIDEO_EXTS.has(ext)) continue;
    const name = path.basename(file, path.extname(file));
    const candidates = (name.match(/\d{6,}/g) ?? []).filter((n) => photos.has(n));
    const preferred = candidates.find((n) => name.includes(`${n}_o`)) ?? candidates.at(-1);
    if (!preferred) {
      unmatched.push(file);
      continue;
    }
    if (VIDEO_EXTS.has(ext)) videos.add(preferred);
    else media.set(preferred, file);
  }

  return { photos, albums, media, videos, unmatched };
}

// ---------------------------------------------------------------------------
// 画像処理とアップロード
// ---------------------------------------------------------------------------
const EXIF_FIELDS = ["Make", "Model", "LensModel", "FNumber", "ExposureTime", "ISO", "FocalLength", "DateTimeOriginal"];

type ExifRaw = {
  Make?: string;
  Model?: string;
  LensModel?: string;
  FNumber?: number;
  ExposureTime?: number;
  ISO?: number;
  FocalLength?: number;
  DateTimeOriginal?: Date;
};

async function readExif(buffer: Buffer) {
  try {
    const raw = ((await exifr.parse(buffer, { pick: EXIF_FIELDS })) ?? {}) as ExifRaw;
    const exif = Object.fromEntries(
      Object.entries({
        make: raw.Make?.trim(),
        model: raw.Model?.trim(),
        lens: raw.LensModel?.trim(),
        fNumber: raw.FNumber,
        exposureTime: raw.ExposureTime,
        iso: raw.ISO,
        focalLength: raw.FocalLength,
      }).filter(([, v]) => v !== undefined && v !== ""),
    );
    // exifr はタイムゾーンなしの日時をローカル時刻の Date にするので、ローカル時刻として書き戻す
    const d = raw.DateTimeOriginal;
    const takenAt =
      d instanceof Date && !Number.isNaN(d.getTime())
        ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${d.toTimeString().slice(0, 8)}`
        : null;
    return { exif, takenAt };
  } catch {
    return { exif: {}, takenAt: null };
  }
}

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  tif: "image/tiff",
  tiff: "image/tiff",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
};

type Context = {
  s3: S3Client;
  db: SupabaseClient;
  publicBucket: string;
  privateBucket: string;
  originalStorageClass?: StorageClass;
};

async function importPhoto(ctx: Context, meta: FlickrPhoto, file: string) {
  const id = stableUuid("photo", meta.id);
  const isPublic = (meta.privacy ?? "public").toLowerCase() === "public";
  const buffer = await readFile(file);
  const ext = path.extname(file).slice(1).toLowerCase();

  const image = sharp(buffer, { autoOrient: true, failOn: "none" });
  const info = await image.metadata();
  const width = info.autoOrient?.width ?? info.width;
  const height = info.autoOrient?.height ?? info.height;
  if (!width || !height) throw new Error("画像サイズを読み取れません");

  const variants = await Promise.all(
    VARIANT_SIZES.map(async (size) => ({
      size,
      body: await image
        .clone()
        .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer(),
    })),
  );

  const { exif, takenAt: exifTakenAt } = await readExif(buffer);

  await Promise.all([
    ctx.s3.send(
      new PutObjectCommand({
        Bucket: ctx.privateBucket,
        Key: originalKey(id, ext),
        Body: buffer,
        ContentType: CONTENT_TYPES[ext] ?? "application/octet-stream",
        StorageClass: ctx.originalStorageClass,
      }),
    ),
    ...variants.map(({ size, body }) =>
      ctx.s3.send(
        new PutObjectCommand({
          // 非公開写真の縮小版は公開バケットに置かない
          Bucket: isPublic ? ctx.publicBucket : ctx.privateBucket,
          Key: isPublic ? variantKey(id, size) : `variants/${variantKey(id, size)}`,
          Body: body,
          ContentType: "image/webp",
          CacheControl: "public, max-age=31536000, immutable",
        }),
      ),
    ),
  ]);

  const postedAt = parseUtcDate(meta.date_imported);
  if (!postedAt) throw new Error(`投稿日時を読み取れません: ${meta.date_imported}`);

  const { error } = await ctx.db.from("photos").upsert(
    {
      id,
      flickr_id: meta.id, // 文字列のまま渡す(JS の数値では大きな ID の精度が落ちる)
      title: toPlainText(meta.name),
      description: toPlainText(meta.description),
      taken_at: parseLocalDate(meta.date_taken) ?? exifTakenAt,
      posted_at: postedAt,
      width,
      height,
      exif,
      tags: (meta.tags ?? []).map((t) => t.tag).filter(Boolean),
      is_public: isPublic,
    },
    { onConflict: "flickr_id" },
  );
  if (error) throw new Error(`DB 登録に失敗: ${error.message}`);
}

async function existingFlickrIds(db: SupabaseClient): Promise<Set<string>> {
  const ids = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("photos")
      .select("flickr_id::text")
      .not("flickr_id", "is", null)
      .order("flickr_id")
      .range(from, from + 999);
    if (error) throw new Error(`登録済みの写真の取得に失敗: ${error.message}`);
    for (const row of data as { flickr_id: string }[]) ids.add(row.flickr_id);
    if (data.length < 1000) return ids;
  }
}

async function importAlbums(db: SupabaseClient, albums: FlickrAlbum[], imported: Set<string>) {
  for (const [index, album] of albums.entries()) {
    const title = toPlainText(album.title) || "(無題)";
    const albumId = stableUuid("album", album.id);
    const photoIds = (album.photos ?? []).map(String).filter((id) => imported.has(id));
    const coverFlickrId = album.cover_photo?.match(/(\d+)\/?$/)?.[1];

    const { error } = await db.from("albums").upsert(
      {
        id: albumId,
        flickr_id: album.id, // アルバム ID は 17 桁あり、JS の数値では精度が落ちる
        title,
        description: toPlainText(album.description),
        cover_photo_id: coverFlickrId && imported.has(coverFlickrId) ? stableUuid("photo", coverFlickrId) : null,
        position: index,
      },
      { onConflict: "flickr_id" },
    );
    if (error) throw new Error(`アルバム「${title}」の登録に失敗: ${error.message}`);

    // 並び順ごと入れ直す
    const del = await db.from("album_photos").delete().eq("album_id", albumId);
    if (del.error) throw new Error(`アルバム「${title}」の更新に失敗: ${del.error.message}`);
    const rows = photoIds.map((flickrId, position) => ({
      album_id: albumId,
      photo_id: stableUuid("photo", flickrId),
      position,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      const ins = await db.from("album_photos").insert(rows.slice(i, i + 500));
      if (ins.error) throw new Error(`アルバム「${title}」の写真の登録に失敗: ${ins.error.message}`);
    }
    console.log(`アルバム: ${title} (${rows.length} 枚)`);
  }
}

async function runPool<T>(items: T[], size: number, worker: (item: T, index: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        await worker(items[index], index);
      }
    }),
  );
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
async function main() {
  console.log(`エクスポートを読み込み中: ${exportDir}`);
  const { photos, albums, media, videos, unmatched } = await loadExport();

  const missing = [...photos.keys()].filter((id) => !media.has(id) && !videos.has(id));
  const privacy = new Map<string, number>();
  for (const p of photos.values()) {
    const key = p.privacy ?? "(なし)";
    privacy.set(key, (privacy.get(key) ?? 0) + 1);
  }

  console.log(`
メタデータ       : ${photos.size} 件
画像ファイル     : ${media.size} 件(メタデータと一致したもの)
動画(対象外)   : ${videos.size} 件
ファイルなし     : ${missing.length} 件
ID 不明のファイル: ${unmatched.length} 件
アルバム         : ${albums.length} 件
公開設定         : ${[...privacy].map(([k, v]) => `${k}=${v}`).join(", ")}
`);
  if (missing.length > 0) console.log(`ファイルなしの例: ${missing.slice(0, 5).join(", ")}`);
  if (unmatched.length > 0) console.log(`ID 不明の例: ${unmatched.slice(0, 5).join(", ")}`);
  if (photos.size === 0) {
    console.error("photo_*.json が見つかりません。アカウントデータの zip も展開しているか確認してください。");
    process.exit(1);
  }
  if (dryRun) return;

  const ctx: Context = {
    s3: new S3Client({
      region: env("S3_REGION"),
      endpoint: process.env.S3_ENDPOINT || undefined, // Cloudflare R2 などを使う場合だけ指定
      forcePathStyle: Boolean(process.env.S3_ENDPOINT),
      credentials: { accessKeyId: env("S3_ACCESS_KEY_ID"), secretAccessKey: env("S3_SECRET_ACCESS_KEY") },
    }),
    db: createClient(env("SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
    publicBucket: env("PUBLIC_BUCKET"),
    privateBucket: env("PRIVATE_BUCKET"),
    originalStorageClass: (process.env.ORIGINAL_STORAGE_CLASS || undefined) as StorageClass | undefined,
  };

  const done = await existingFlickrIds(ctx.db);
  const todo = [...media.entries()].filter(([id]) => !done.has(id)).slice(0, limit);
  console.log(`登録済み ${done.size} 件、今回処理 ${todo.length} 件(並列数 ${concurrency})\n`);

  const failures: { flickrId: string; file: string; error: string }[] = [];
  let finished = 0;
  const started = Date.now();
  await runPool(todo, concurrency, async ([flickrId, file]) => {
    try {
      await importPhoto(ctx, photos.get(flickrId)!, file);
      done.add(flickrId);
    } catch (e) {
      failures.push({ flickrId, file, error: e instanceof Error ? e.message : String(e) });
    }
    finished++;
    if (finished % 25 === 0 || finished === todo.length) {
      const perPhoto = (Date.now() - started) / finished;
      const eta = Math.round(((todo.length - finished) * perPhoto) / 60000);
      console.log(`[${finished}/${todo.length}] 失敗 ${failures.length} 件、残り約 ${eta} 分`);
    }
  });

  if (failures.length > 0) {
    const logFile = path.resolve(`import-failures-${Date.now()}.json`);
    await writeFile(logFile, JSON.stringify(failures, null, 2));
    console.log(`\n${failures.length} 件失敗しました。詳細: ${logFile}`);
    console.log("原因を直して再実行すると、失敗した写真だけ処理します。");
  }

  console.log("\nアルバムを登録中…");
  await importAlbums(ctx.db, albums, done);
  console.log("\n完了しました");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
