import "server-only";
import { createClient } from "@supabase/supabase-js";

// 閲覧用クライアント。publishable(anon) キーなので RLS により公開写真しか読めない。
export function supabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error(
      "SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY が設定されていません。.env.local を確認してください(手順は README の「ローカル開発」)",
    );
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
