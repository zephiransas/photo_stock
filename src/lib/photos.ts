import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { supabase } from "./supabase";
import { scaledWidth, srcSet, variantUrl } from "./images";
import type { ExifSummary } from "./image-processing";

// DB へのアクセスはすべてここを通す。'use cache' で結果をサーバーのメモリにキャッシュする(期間は next.config.ts の "photos"。本番 1 時間)ので、
// アクセスが多くても Supabase へのクエリはほとんど発生しない。
// 写真を追加・更新したら revalidateTag("photos") でキャッシュを捨てられる。

export const PAGE_SIZE = 60;

export type PhotoCard = {
  id: string;
  title: string;
  width: number;
  height: number;
  src: string; // グリッド用の小さい画像
  srcSet: string;
};

export type Page = {
  photos: PhotoCard[];
  nextCursor: string | null;
};

export type { ExifSummary };

export type PhotoDetail = PhotoCard & {
  description: string;
  takenAt: string | null;
  postedAt: string;
  exif: ExifSummary;
  tags: string[];
  largeSrc: string;
  ogImage: { url: string; width: number; height: number }; // 共有したときのプレビュー画像(長辺 1280px)
  albums: { id: string; title: string }[];
  newerId: string | null;
  olderId: string | null;
};

export type AlbumSummary = {
  id: string;
  title: string;
  description: string;
  photoCount: number;
  cover: PhotoCard | null;
};

type PhotoRow = {
  id: string;
  title: string;
  description: string;
  taken_at: string | null;
  posted_at: string;
  width: number;
  height: number;
  exif: ExifSummary;
  tags: string[];
};

const CARD_COLUMNS = "id, title, width, height";

function imageBaseUrl() {
  const url = process.env.IMAGE_BASE_URL;
  if (!url) throw new Error("IMAGE_BASE_URL が設定されていません。.env.local を確認してください");
  return url;
}

function toCard(row: Pick<PhotoRow, "id" | "title" | "width" | "height">): PhotoCard {
  const base = imageBaseUrl();
  return {
    id: row.id,
    title: row.title,
    width: row.width,
    height: row.height,
    src: variantUrl(base, row.id, 640),
    srcSet: srcSet(base, row.id, row.width, row.height),
  };
}

function encodeCursor(parts: (string | number)[]) {
  return Buffer.from(parts.join("~")).toString("base64url");
}

function decodeCursor(cursor: string) {
  return Buffer.from(cursor, "base64url").toString("utf8").split("~");
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string) {
  return UUID_RE.test(value);
}

// フォトストリーム: 投稿日時の新しい順
export async function getStreamPage(cursor: string | null): Promise<Page> {
  "use cache";
  cacheLife("photos");
  cacheTag("photos");

  let cursorPostedAt: string | null = null;
  let cursorId: string | null = null;
  if (cursor) {
    const [postedAt, id] = decodeCursor(cursor);
    if (!postedAt || !id || !isUuid(id) || Number.isNaN(Date.parse(postedAt))) {
      return { photos: [], nextCursor: null };
    }
    cursorPostedAt = postedAt;
    cursorId = id;
  }

  const { data, error } = await supabase().rpc("photo_stream", {
    cursor_posted_at: cursorPostedAt,
    cursor_id: cursorId,
    page_size: PAGE_SIZE,
  });
  if (error) throw new Error(`フォトストリームの取得に失敗しました: ${error.message}`);

  const rows = data as PhotoRow[];
  const last = rows.at(-1);
  return {
    photos: rows.map(toCard),
    nextCursor: rows.length === PAGE_SIZE && last ? encodeCursor([last.posted_at, last.id]) : null,
  };
}

export async function getPhoto(id: string): Promise<PhotoDetail | null> {
  "use cache";
  cacheLife("photos");
  cacheTag("photos");

  if (!isUuid(id)) return null;
  const db = supabase();

  const [photoRes, albumsRes, neighborsRes] = await Promise.all([
    db
      .from("photos")
      .select("id, title, description, taken_at, posted_at, width, height, exif, tags")
      .eq("id", id)
      .maybeSingle<PhotoRow>(),
    db
      .from("album_photos")
      .select("albums!inner(id, title)")
      .eq("photo_id", id)
      .returns<{ albums: { id: string; title: string } }[]>(),
    db.rpc("photo_neighbors", { target: id }),
  ]);

  if (photoRes.error) throw new Error(`写真の取得に失敗しました: ${photoRes.error.message}`);
  if (!photoRes.data) return null;
  if (albumsRes.error) throw new Error(`アルバムの取得に失敗しました: ${albumsRes.error.message}`);
  if (neighborsRes.error) throw new Error(`前後の写真の取得に失敗しました: ${neighborsRes.error.message}`);

  const row = photoRes.data;
  const neighbors = (neighborsRes.data as { newer_id: string | null; older_id: string | null }[])[0];

  return {
    ...toCard(row),
    description: row.description,
    takenAt: row.taken_at,
    postedAt: row.posted_at,
    exif: row.exif ?? {},
    tags: row.tags ?? [],
    largeSrc: variantUrl(imageBaseUrl(), row.id, 2048),
    ogImage: {
      url: variantUrl(imageBaseUrl(), row.id, 1280),
      width: scaledWidth(row.width, row.height, 1280),
      height: scaledWidth(row.height, row.width, 1280),
    },
    albums: (albumsRes.data ?? []).map((r) => r.albums),
    newerId: neighbors?.newer_id ?? null,
    olderId: neighbors?.older_id ?? null,
  };
}

export async function getAlbums(): Promise<AlbumSummary[]> {
  "use cache";
  cacheLife("photos");
  cacheTag("photos");

  const db = supabase();
  const { data, error } = await db
    .from("album_summaries")
    .select("id, title, description, photo_count, cover_photo_id")
    .order("position")
    .order("created_at", { ascending: false })
    .returns<
      {
        id: string;
        title: string;
        description: string;
        photo_count: number;
        cover_photo_id: string | null;
      }[]
    >();
  if (error) throw new Error(`アルバム一覧の取得に失敗しました: ${error.message}`);

  const coverIds = data.map((a) => a.cover_photo_id).filter((v): v is string => v !== null);
  const covers = new Map<string, PhotoCard>();
  if (coverIds.length > 0) {
    const { data: photos, error: coverError } = await db
      .from("photos")
      .select(CARD_COLUMNS)
      .in("id", coverIds)
      .returns<Pick<PhotoRow, "id" | "title" | "width" | "height">[]>();
    if (coverError) throw new Error(`カバー写真の取得に失敗しました: ${coverError.message}`);
    for (const p of photos) covers.set(p.id, toCard(p));
  }

  return data.map((a) => ({
    id: a.id,
    title: a.title,
    description: a.description,
    photoCount: a.photo_count,
    cover: a.cover_photo_id ? (covers.get(a.cover_photo_id) ?? null) : null,
  }));
}

export async function getAlbum(
  id: string,
): Promise<{ id: string; title: string; description: string; photoCount: number } | null> {
  "use cache";
  cacheLife("photos");
  cacheTag("photos");

  if (!isUuid(id)) return null;
  const { data, error } = await supabase()
    .from("album_summaries")
    .select("id, title, description, photo_count")
    .eq("id", id)
    .maybeSingle<{ id: string; title: string; description: string; photo_count: number }>();
  if (error) throw new Error(`アルバムの取得に失敗しました: ${error.message}`);
  if (!data) return null;
  return { id: data.id, title: data.title, description: data.description, photoCount: data.photo_count };
}

// アルバム内の写真: アルバムで指定された並び順
export async function getAlbumPage(albumId: string, cursor: string | null): Promise<Page> {
  "use cache";
  cacheLife("photos");
  cacheTag("photos");

  if (!isUuid(albumId)) return { photos: [], nextCursor: null };
  const after = cursor ? Number(decodeCursor(cursor)[0]) : -1;
  if (!Number.isInteger(after)) return { photos: [], nextCursor: null };

  const { data, error } = await supabase()
    .from("album_photos")
    .select(`position, photos!inner(${CARD_COLUMNS})`)
    .eq("album_id", albumId)
    .gt("position", after)
    .order("position")
    .limit(PAGE_SIZE)
    .returns<{ position: number; photos: Pick<PhotoRow, "id" | "title" | "width" | "height"> }[]>();
  if (error) throw new Error(`アルバムの写真の取得に失敗しました: ${error.message}`);

  const last = data.at(-1);
  return {
    photos: data.map((r) => toCard(r.photos)),
    nextCursor: data.length === PAGE_SIZE && last ? encodeCursor([last.position]) : null,
  };
}
