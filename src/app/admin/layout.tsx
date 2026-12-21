import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "管理",
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return <div className="mx-auto max-w-5xl">{children}</div>;
}
