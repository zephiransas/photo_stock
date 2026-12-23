"use server";

import { redirect } from "next/navigation";
import { revalidateTag, updateTag } from "next/cache";
import { createSupabaseServerClient, getAdmin } from "@/lib/admin/auth";
import { isAdminEmail } from "@/lib/admin/emails";
import { serviceClient, type AlbumOption } from "@/lib/admin/db";
import { invalidatePhotoImages } from "@/lib/cdn";
import { isUuid } from "@/lib/photos";
import { createStorageFromEnv } from "@/lib/storage";

export type LoginState = { error: string | null; email: string };

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { error: "メールアドレスとパスワードを入力してください", email };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) return { error: "メールアドレスかパスワードが違います", email };
  if (!isAdminEmail(data.user.email)) {
    await supabase.auth.signOut();
    return { error: "このアカウントには管理画面の権限がありません", email };
  }
  redirect("/admin/upload");
}

export async function logout() {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  redirect("/admin/login");
}

export type CreateAlbumResult = { ok: true; album: AlbumOption } | { ok: false; error: string };

// 新しいアルバムを作る。アルバム一覧の先頭に表示されるようにする
export async function createAlbum(title: string): Promise<CreateAlbumResult> {
  if (!(await getAdmin())) return { ok: false, error: "ログインし直してください" };
  const name = title.trim().slice(0, 200);
  if (!name) return { ok: false, error: "アルバム名を入力してください" };

  const db = serviceClient();
  const { data: first } = await db.from("albums").select("position").order("position").limit(1).maybeSingle();
  const { data, error } = await db
    .from("albums")
    .insert({ title: name, position: (first?.position ?? 1) - 1 })
    .select("id, title")
    .single();
  if (error) return { ok: false, error: `アルバムを作成できませんでした: ${error.message}` };

  revalidateTag("photos", { expire: 0 });
  return { ok: true, album: data };
}

export type DeletePhotoResult = { error: string };

/**
 * 写真を削除して、次の写真(古い方。なければ新しい方、それもなければフォトストリーム)へ移る。
 * 画像 → CDN のキャッシュ → DB の順に消す。途中で失敗しても DB の行が残るので、もう一度押せば続きから消せる
 * (どの手順も、すでに消えているものに対しては何もしない)。
 * アルバムからは外れ(album_photos は ON DELETE CASCADE)、カバーだった場合はアルバムの先頭の写真に代わる。
 */
export async function deletePhoto(photoId: string): Promise<DeletePhotoResult> {
  if (!(await getAdmin())) return { error: "ログインし直してください" };
  if (!isUuid(photoId)) return { error: "写真の指定が正しくありません" };

  const db = serviceClient();
  const [{ data: photo, error: findError }, neighbors] = await Promise.all([
    db.from("photos").select("id, is_public").eq("id", photoId).maybeSingle<{ id: string; is_public: boolean }>(),
    db.rpc("photo_neighbors", { target: photoId }),
  ]);
  if (findError) return { error: `写真の取得に失敗しました: ${findError.message}` };
  if (!photo) return { error: "写真が見つかりません(すでに削除されています)" };

  try {
    await createStorageFromEnv().deletePhoto(photo.id, photo.is_public);
  } catch (e) {
    console.error("delete images failed", photo.id, e);
    return { error: "画像ファイルの削除に失敗しました。もう一度お試しください" };
  }
  try {
    if (photo.is_public) await invalidatePhotoImages(photo.id);
  } catch (e) {
    console.error("cdn invalidation failed", photo.id, e);
    return { error: "CDN のキャッシュの削除に失敗しました。もう一度お試しください" };
  }

  const { error: deleteError } = await db.from("photos").delete().eq("id", photo.id);
  if (deleteError) return { error: `写真の削除に失敗しました: ${deleteError.message}` };

  updateTag("photos");
  const next = (neighbors.data as { newer_id: string | null; older_id: string | null }[] | null)?.[0];
  const nextId = next?.older_id ?? next?.newer_id;
  redirect(nextId ? `/photos/${nextId}` : "/");
}
