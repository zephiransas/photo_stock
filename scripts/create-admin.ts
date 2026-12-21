/**
 * 管理画面にログインするユーザーを作る(すでにあればパスワードを更新する)。
 *
 *   pnpm admin:create --email you@example.com --password '...'
 *
 * 管理画面に入るには、このメールアドレスを環境変数 ADMIN_EMAILS にも入れておく。
 * 本番では Supabase ダッシュボードの Authentication → Users → Add user でも作れる。
 */
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";

const { values: args } = parseArgs({
  options: {
    email: { type: "string" },
    password: { type: "string" },
    "env-file": { type: "string", default: ".env.local" },
  },
});

if (!args.email || !args.password) {
  console.error("使い方: pnpm admin:create --email <メールアドレス> --password <パスワード>");
  process.exit(1);
}
if (existsSync(args["env-file"])) process.loadEnvFile(args["env-file"]);

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error("SUPABASE_URL / SUPABASE_SECRET_KEY が設定されていません");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

async function main() {
  const email = args.email!.toLowerCase();
  const { data: list, error: listError } = await db.auth.admin.listUsers({ perPage: 1000 });
  if (listError) throw listError;
  const existing = list.users.find((u) => u.email?.toLowerCase() === email);

  if (existing) {
    const { error } = await db.auth.admin.updateUserById(existing.id, { password: args.password });
    if (error) throw error;
    console.log(`パスワードを更新しました: ${email}`);
  } else {
    const { error } = await db.auth.admin.createUser({ email, password: args.password, email_confirm: true });
    if (error) throw error;
    console.log(`ユーザーを作成しました: ${email}`);
  }

  const allowed = (process.env.ADMIN_EMAILS ?? "").toLowerCase().split(",").map((s) => s.trim());
  if (!allowed.includes(email)) console.log(`※ ADMIN_EMAILS に ${email} を追加してください`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
