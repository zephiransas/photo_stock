// 管理者として許可するメールアドレス(環境変数 ADMIN_EMAILS、カンマ区切り)。
// proxy からも使うので server-only は付けない
export function isAdminEmail(email: string | undefined | null) {
  if (!email) return false;
  const allowed = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email.toLowerCase());
}
