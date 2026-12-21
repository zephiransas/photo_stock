import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isAdminEmail } from "@/lib/admin/emails";

// 管理画面: ログインのトークンを更新し、未ログインならログイン画面へ送る。
// ここは振り分けだけで、管理者かどうかの最終確認は各ページ・API で行う。
// アップロード API(/api/admin/*)は対象外にする(proxy を通すとリクエスト本文が 10MB で切られるため)。
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });

  const { data } = await supabase.auth.getUser();
  const isAdmin = isAdminEmail(data.user?.email);
  const isLoginPage = request.nextUrl.pathname === "/admin/login";

  if (!isAdmin && !isLoginPage) {
    return NextResponse.redirect(new URL("/admin/login", request.url));
  }
  if (isAdmin && isLoginPage) {
    return NextResponse.redirect(new URL("/admin/upload", request.url));
  }
  return response;
}

export const config = {
  matcher: ["/admin/:path*"],
};
