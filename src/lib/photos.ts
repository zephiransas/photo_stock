import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cacheLife, cacheTag } from "next/cache";
import { supabase } from "./supabase";
import { scaledWidth, srcSetFrom, variantUrl, type VariantSize } from "./images";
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
  date?: string; // フォトストリームでの日付の見出し(YYYY-MM-DD。撮影日、なければ投稿日)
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
  isPublic: boolean; // 非公開写真は管理者にだけ見せる(src/lib/admin/photos.ts)
  exif: ExifSummary;
  tags: string[];
  largeSrc: string;
  ogImage: { url: string; width: number; height: number }; // 共有したときのプレビュー画像(長辺 1280px)
  albums: { id: string; title: string }[];
  newerId: string | null;
  olderId: string | null;
};

// アルバムから写真を開いたときの、アルバムの中での位置と前後の写真(アルバムの並び順)
export type AlbumContext = {
  albumId: string;
  title: string;
  index: number; // 何枚目か(1 から)
  total: number;
  prevId: string | null;
  nextId: string | null;
};

export type AlbumSummary = {
  id: string;
  title: string;
  description: string;
  photoCount: number;
  cover: PhotoCard | null;
  isPrivate?: boolean; // 公開写真が 1 枚もないアルバム(管理者にだけ見せる)
};

export type PhotoRow = {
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

export const CARD_COLUMNS = "id, title, width, height";
export const DETAIL_COLUMNS = "id, title, description, taken_at, posted_at, width, height, exif, tags";

export type VariantUrl = (size: VariantSize) => string;

function imageBaseUrl() {
  const url = process.env.IMAGE_BASE_URL;
  if (!url) throw new Error("IMAGE_BASE_URL が設定されていません。.env.local を確認してください");
  return url;
}

// 公開写真の縮小版の URL(CDN)
export function publicVariantUrl(photoId: string): VariantUrl {
  const base = imageBaseUrl();
  return (size) => variantUrl(base, photoId, size);
}

export function buildCard(row: Pick<PhotoRow, "id" | "title" | "width" | "height">, urlFor: VariantUrl): PhotoCard {
  return {
    id: row.id,
    title: row.title,
    width: row.width,
    height: row.height,
    src: urlFor(640),
    srcSet: srcSetFrom(row.width, row.height, urlFor),
  };
}

function toCard(row: Pick<PhotoRow, "id" | "title" | "width" | "height">): PhotoCard {
  return buildCard(row, publicVariantUrl(row.id));
}

export function buildDetail(
  row: PhotoRow,
  isPublic: boolean,
  urlFor: VariantUrl,
  albums: { id: string; title: string }[],
  neighbors: { newerId: string | null; olderId: string | null },
): PhotoDetail {
  return {
    ...buildCard(row, urlFor),
    description: row.description,
    takenAt: row.taken_at,
    postedAt: row.posted_at,
    isPublic,
    exif: row.exif ?? {},
    tags: row.tags ?? [],
    largeSrc: urlFor(2048),
    ogImage: {
      url: urlFor(1280),
      width: scaledWidth(row.width, row.height, 1280),
      height: scaledWidth(row.height, row.width, 1280),
    },
    albums,
    ...neighbors,
  };
}

export function encodeCursor(parts: (string | number)[]) {
  return Buffer.from(parts.join("~")).toString("base64url");
}

export function decodeCursor(cursor: string) {
  return Buffer.from(cursor, "base64url").toString("utf8").split("~");
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string) {
  return UUID_RE.test(value);
}

// フォトストリーム: 撮影日時の新しい順(撮影日時のない写真は投稿日時で並べる。DB の shot_at 列)
export async function getStreamPage(cursor: string | null): Promise<Page> {
  "use cache";
  cacheLife("photos");
  cacheTag("photos");

  let cursorShotAt: string | null = null;
  let cursorId: string | null = null;
  if (cursor) {
    const [shotAt, id] = decodeCursor(cursor);
    if (!shotAt || !id || !isUuid(id) || Number.isNaN(Date.parse(shotAt))) {
      return { photos: [], nextCursor: null };
    }
    cursorShotAt = shotAt;
    cursorId = id;
  }

  const { data, error } = await supabase().rpc("photo_timeline", {
    cursor_shot_at: cursorShotAt,
    cursor_id: cursorId,
    page_size: PAGE_SIZE,
  });
  if (error) throw new Error(`フォトストリームの取得に失敗しました: ${error.message}`);

  // shot_at はタイムゾーンなしの日時(例: 2021-10-21T14:05:00)なので、先頭の 10 文字が日付
  const rows = data as (PhotoRow & { shot_at: string })[];
  const last = rows.at(-1);
  return {
    photos: rows.map((row) => ({ ...toCard(row), date: row.shot_at.slice(0, 10) })),
    nextCursor: rows.length === PAGE_SIZE && last ? encodeCursor([last.shot_at, last.id]) : null,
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
      .select(DETAIL_COLUMNS)
      .eq("id", id)
      .maybeSingle<PhotoRow>(),
    db
      .from("album_photos")
      .select("albums!inner(id, title)")
      .eq("photo_id", id)
      .returns<{ albums: { id: string; title: string } }[]>(),
    db.rpc("photo_timeline_neighbors", { target: id }),
  ]);

  if (photoRes.error) throw new Error(`写真の取得に失敗しました: ${photoRes.error.message}`);
  if (!photoRes.data) return null;
  if (albumsRes.error) throw new Error(`アルバムの取得に失敗しました: ${albumsRes.error.message}`);
  if (neighborsRes.error) throw new Error(`前後の写真の取得に失敗しました: ${neighborsRes.error.message}`);

  const row = photoRes.data;
  const neighbors = (neighborsRes.data as { newer_id: string | null; older_id: string | null }[])[0];

  return buildDetail(
    row,
    true,
    publicVariantUrl(row.id),
    (albumsRes.data ?? []).map((r) => r.albums),
    { newerId: neighbors?.newer_id ?? null, olderId: neighbors?.older_id ?? null },
  );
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

/**
 * アルバムの中での位置と前後の写真。写真がそのアルバムに入っていなければ null。
 * 渡したクライアントの権限で読む(公開用のクライアントなら RLS で公開写真だけを数える)
 */
export async function queryAlbumContext(
  db: SupabaseClient,
  albumId: string,
  photoId: string,
): Promise<AlbumContext | null> {
  if (!isUuid(albumId) || !isUuid(photoId)) return null;
  const { data: current, error } = await db
    .from("album_photos")
    .select("position")
    .eq("album_id", albumId)
    .eq("photo_id", photoId)
    .maybeSingle<{ position: number }>();
  if (error) throw new Error(`アルバムの中の位置の取得に失敗しました: ${error.message}`);
  if (!current) return null;

  const entries = () => db.from("album_photos").select("photo_id").eq("album_id", albumId);
  const count = () => db.from("album_photos").select("photo_id", { count: "exact", head: true }).eq("album_id", albumId);
  const [album, prev, next, before, total] = await Promise.all([
    db.from("albums").select("title").eq("id", albumId).maybeSingle<{ title: string }>(),
    entries()
      .lt("position", current.position)
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle<{ photo_id: string }>(),
    entries().gt("position", current.position).order("position").limit(1).maybeSingle<{ photo_id: string }>(),
    count().lt("position", current.position),
    count(),
  ]);
  for (const res of [album, prev, next, before, total]) {
    if (res.error) throw new Error(`アルバムの中の位置の取得に失敗しました: ${res.error.message}`);
  }
  if (!album.data) return null;
  return {
    albumId,
    title: album.data.title,
    index: (before.count ?? 0) + 1,
    total: total.count ?? 0,
    prevId: prev.data?.photo_id ?? null,
    nextId: next.data?.photo_id ?? null,
  };
}

export async function getAlbumContext(albumId: string, photoId: string): Promise<AlbumContext | null> {
  "use cache";
  cacheLife("photos");
  cacheTag("photos");
  return queryAlbumContext(supabase(), albumId, photoId);
}
