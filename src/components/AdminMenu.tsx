import Link from "next/link";
import { logout } from "@/app/admin/actions";
import { getAdminIfSignedIn } from "@/lib/admin/auth";

// 管理者でログインしているときだけ、ヘッダーに出す管理用のリンク。
// ログイン状態はリクエストごとに読むので、レイアウトの Suspense の中で描画する
export async function AdminMenu() {
  const admin = await getAdminIfSignedIn();
  if (!admin) return null;
  return (
    <div className="col-span-2 mt-2 flex gap-4 justify-self-end text-sm whitespace-nowrap sm:col-span-1 sm:mt-0 sm:gap-5 sm:border-l sm:border-neutral-300 sm:pl-5 sm:dark:border-neutral-700">
      <Link href="/admin/upload" className="hover:underline">
        アップロード
      </Link>
      <form action={logout}>
        <button type="submit" title={`${admin.email} からログアウト`} className="cursor-pointer hover:underline">
          ログアウト
        </button>
      </form>
    </div>
  );
}
