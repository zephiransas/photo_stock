import Link from "next/link";

export default function NotFound() {
  return (
    <div className="py-24 text-center">
      <h1 className="text-xl font-semibold">ページが見つかりません</h1>
      <p className="mt-4">
        <Link href="/" className="underline">
          フォトストリームへ戻る
        </Link>
      </p>
    </div>
  );
}
