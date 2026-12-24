import "server-only";
import {
  buildCard,
  buildDetail,
  CARD_COLUMNS,
  decodeCursor,
  DETAIL_COLUMNS,
  encodeCursor,
  getAlbums,
  isUuid,
  PAGE_SIZE,
  publicVariantUrl,
  queryAlbumContext,
  type AlbumContext,
  type AlbumSummary,
  type Page,
  type PhotoCard,
  type PhotoDetail,
  type PhotoRow,
  type VariantUrl,
} from "@/lib/photos";
import { serviceClient } from "./db";
import { privateVariantUrls } from "./private-images";

// 管理者だけに見せる、非公開写真を含めた閲覧用のデータ。
// secret キーで RLS を通さずに読むので、必ず管理者だと確かめた後に呼ぶ。
// 署名付き URL を含み、管理者以外に渡してはいけないので 'use cache' は使わない(アクセスは管理者だけなので少ない)。

type CardRow = Pick<PhotoRow, "id" | "title" | "width" | "height"> & { is_public: boolean };

const ADMIN_CARD_COLUMNS = `${CARD_COLUMNS}, is_public`;

async function toCards(rows: CardRow[]): Promise<PhotoCard[]> {
  const signed = await privateVariantUrls(rows.filter((r) => !r.is_public).map((r) => r.id));
  return rows.map((r) => buildCard(r, r.is_public ? publicVariantUrl(r.id) : signed.get(r.id)!));
}

// すべてのアルバム。公開写真のないアルバム(公開のページには出ない)には isPrivate を付ける。
// 枚数は非公開写真も含めた数
export async function getAlbumsForAdmin(): Promise<AlbumSummary[]> {
  const db = serviceClient();
  const [{ data, error }, publicAlbums] = await Promise.all([
    db
      .from("albums")
      .select("id, title, description, cover_photo_id, album_photos(count)")
      .order("position")
      .order("created_at", { ascending: false })
      .returns<
        {
          id: string;
          title: string;
          description: string;
          cover_photo_id: string | null;
          album_photos: { count: number }[];
        }[]
      >(),
    getAlbums(),
  ]);
  if (error) throw new Error(`アルバム一覧の取得に失敗しました: ${error.message}`);
  const publicIds = new Set(publicAlbums.map((a) => a.id));

  // カバーが決まっていないアルバムは先頭の写真を使う
  const coverIds = new Map<string, string>();
  await Promise.all(
    data.map(async (a) => {
      if (a.cover_photo_id) {
        coverIds.set(a.id, a.cover_photo_id);
        return;
      }
      const { data: first, error: firstError } = await db
        .from("album_photos")
        .select("photo_id")
        .eq("album_id", a.id)
        .order("position")
        .limit(1)
        .maybeSingle<{ photo_id: string }>();
      if (firstError) throw new Error(`カバー写真の取得に失敗しました: ${firstError.message}`);
      if (first) coverIds.set(a.id, first.photo_id);
    }),
  );

  const covers = new Map<string, PhotoCard>();
  if (coverIds.size > 0) {
    const { data: photos, error: coverError } = await db
      .from("photos")
      .select(ADMIN_CARD_COLUMNS)
      .in("id", [...new Set(coverIds.values())])
      .returns<CardRow[]>();
    if (coverError) throw new Error(`カバー写真の取得に失敗しました: ${coverError.message}`);
    for (const card of await toCards(photos)) covers.set(card.id, card);
  }

  return data.map((a) => {
    const coverId = coverIds.get(a.id);
    return {
      id: a.id,
      title: a.title,
      description: a.description,
      photoCount: a.album_photos[0]?.count ?? 0,
      cover: coverId ? (covers.get(coverId) ?? null) : null,
      isPrivate: !publicIds.has(a.id),
    };
  });
}

export async function getAlbumForAdmin(
  id: string,
): Promise<{ id: string; title: string; description: string; photoCount: number; isPrivate: boolean } | null> {
  if (!isUuid(id)) return null;
  const db = serviceClient();
  const [{ data, error }, publicCount] = await Promise.all([
    db
      .from("albums")
      .select("id, title, description, album_photos(count)")
      .eq("id", id)
      .maybeSingle<{ id: string; title: string; description: string; album_photos: { count: number }[] }>(),
    db
      .from("album_photos")
      .select("photo_id, photos!inner(is_public)", { count: "exact", head: true })
      .eq("album_id", id)
      .eq("photos.is_public", true),
  ]);
  if (error) throw new Error(`アルバムの取得に失敗しました: ${error.message}`);
  if (publicCount.error) throw new Error(`アルバムの取得に失敗しました: ${publicCount.error.message}`);
  if (!data) return null;
  return {
    id: data.id,
    title: data.title,
    description: data.description,
    photoCount: data.album_photos[0]?.count ?? 0,
    isPrivate: (publicCount.count ?? 0) === 0,
  };
}

// アルバム内の写真(非公開写真を含む)。並び順とカーソルは公開のもの(getAlbumPage)と同じ
export async function getAlbumPageForAdmin(albumId: string, cursor: string | null): Promise<Page> {
  if (!isUuid(albumId)) return { photos: [], nextCursor: null };
  const after = cursor ? Number(decodeCursor(cursor)[0]) : -1;
  if (!Number.isInteger(after)) return { photos: [], nextCursor: null };

  const { data, error } = await serviceClient()
    .from("album_photos")
    .select(`position, photos!inner(${ADMIN_CARD_COLUMNS})`)
    .eq("album_id", albumId)
    .gt("position", after)
    .order("position")
    .limit(PAGE_SIZE)
    .returns<{ position: number; photos: CardRow }[]>();
  if (error) throw new Error(`アルバムの写真の取得に失敗しました: ${error.message}`);

  const last = data.at(-1);
  return {
    photos: await toCards(data.map((r) => r.photos)),
    nextCursor: data.length === PAGE_SIZE && last ? encodeCursor([last.position]) : null,
  };
}

/**
 * 非公開写真を含めた、フォトストリームの並び(撮影日時の順)での前後の写真。
 * 非公開写真の詳細ページと、写真を削除した後の移る先で使う
 */
export async function getNeighborsForAdmin(photoId: string): Promise<{ newerId: string | null; olderId: string | null }> {
  // secret キーで呼ぶので、RLS を通さずに非公開写真も含めた並びになる
  const { data, error } = await serviceClient().rpc("photo_timeline_neighbors", { target: photoId });
  if (error) throw new Error(`前後の写真の取得に失敗しました: ${error.message}`);
  const row = (data as { newer_id: string | null; older_id: string | null }[])[0];
  return { newerId: row?.newer_id ?? null, olderId: row?.older_id ?? null };
}

// 非公開写真の詳細。公開写真は getPhoto(キャッシュあり)を使うので、ここでは非公開写真だけを返す
export async function getPrivatePhotoForAdmin(id: string): Promise<PhotoDetail | null> {
  if (!isUuid(id)) return null;
  const db = serviceClient();
  const [photoRes, albumsRes] = await Promise.all([
    db
      .from("photos")
      .select(DETAIL_COLUMNS)
      .eq("id", id)
      .eq("is_public", false)
      .maybeSingle<PhotoRow>(),
    db
      .from("album_photos")
      .select("albums!inner(id, title)")
      .eq("photo_id", id)
      .returns<{ albums: { id: string; title: string } }[]>(),
  ]);
  if (photoRes.error) throw new Error(`写真の取得に失敗しました: ${photoRes.error.message}`);
  if (!photoRes.data) return null;
  if (albumsRes.error) throw new Error(`アルバムの取得に失敗しました: ${albumsRes.error.message}`);

  const row = photoRes.data;
  const [signed, neighbors] = await Promise.all([privateVariantUrls([row.id]), getNeighborsForAdmin(row.id)]);
  const urlFor: VariantUrl = signed.get(row.id)!;
  return buildDetail(
    row,
    false,
    urlFor,
    (albumsRes.data ?? []).map((r) => r.albums),
    neighbors,
  );
}

// アルバムの中での位置と前後の写真(非公開写真も含めて数える)
export async function getAlbumContextForAdmin(albumId: string, photoId: string): Promise<AlbumContext | null> {
  return queryAlbumContext(serviceClient(), albumId, photoId);
}
