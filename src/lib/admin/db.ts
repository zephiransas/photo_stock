import "server-only";
import { createClient } from "@supabase/supabase-js";

// 書き込み用クライアント(secret キー。RLS を無視する)。管理者の確認を済ませた処理からだけ使う
export function serviceClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SECRET_KEY が設定されていません");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export type AlbumOption = { id: string; title: string };

// 非公開写真だけのアルバムも含めたすべてのアルバム
export async function listAllAlbums(): Promise<AlbumOption[]> {
  const { data, error } = await serviceClient()
    .from("albums")
    .select("id, title")
    .order("position")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`アルバムの取得に失敗しました: ${error.message}`);
  return data;
}
