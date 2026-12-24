import "server-only";
import { createServerClient } from "@supabase/ssr";
import { io } from "next/cache";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isAdminEmail } from "./emails";
import { hasSessionCookie } from "./session-cookie";

function supabaseEnv() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY が設定されていません");
  return { url, key };
}

// ログイン状態(Cookie)を扱う Supabase クライアント。Server Component・Server Action・Route Handler で使う
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  // Supabase の認証クライアントは作成時に Date.now() を読むので、プリレンダーの対象から外す
  await io();
  const { url, key } = supabaseEnv();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Server Component からは Cookie を書けない。トークンの更新は proxy が行う
        }
      },
    },
  });
}

export type Admin = { id: string; email: string };

// 公開ページ用: ログイン Cookie がなければ Supabase に問い合わせずに null を返す(閲覧者のたびに認証 API を呼ばない)
export async function getAdminIfSignedIn(): Promise<Admin | null> {
  const cookieStore = await cookies();
  if (!hasSessionCookie(cookieStore.getAll())) return null;
  return getAdmin();
}

// ログイン中の管理者。未ログイン・管理者以外は null。
// 1 つのページの中で何度呼んでも、Supabase への問い合わせは 1 回にする(React の cache。リクエストごとに捨てられる)
export const getAdmin = cache(async (): Promise<Admin | null> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user || !isAdminEmail(data.user.email)) return null;
  return { id: data.user.id, email: data.user.email! };
});

export async function requireAdmin(): Promise<Admin> {
  const admin = await getAdmin();
  if (!admin) redirect("/admin/login");
  return admin;
}
