import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminMenu } from "@/components/AdminMenu";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  description: "zephiransas の写真",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <header className="border-b border-neutral-200 dark:border-neutral-800">
          {/* スマホでは管理メニュー(管理者のときだけ)を 2 段目に回す。PC では右端に並べる */}
          <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-3 sm:grid-flow-col sm:grid-cols-[minmax(0,1fr)] sm:gap-x-5">
            <Link href="/" className="truncate font-semibold tracking-tight">
              {SITE_NAME}
            </Link>
            <nav className="flex gap-4 text-sm whitespace-nowrap sm:gap-5">
              <Link href="/" className="hover:underline">
                フォトストリーム
              </Link>
              <Link href="/albums" className="hover:underline">
                アルバム
              </Link>
            </nav>
            <Suspense fallback={null}>
              <AdminMenu />
            </Suspense>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
