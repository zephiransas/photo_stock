// Supabase のログイン Cookie(sb-<プロジェクト>-auth-token。長いと .0, .1 … に分かれる)があるか。
// proxy からも使うので server-only は付けない
export function hasSessionCookie(cookies: { name: string }[]) {
  return cookies.some((c) => /^sb-.+-auth-token(\.\d+)?$/.test(c.name));
}
