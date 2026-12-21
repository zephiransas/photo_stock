"use server";

import { redirect } from "next/navigation";
import { revalidateTag } from "next/cache";
import { createSupabaseServerClient, getAdmin } from "@/lib/admin/auth";
import { isAdminEmail } from "@/lib/admin/emails";
import { serviceClient, type AlbumOption } from "@/lib/admin/db";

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
