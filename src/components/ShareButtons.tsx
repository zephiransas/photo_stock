"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SITE_NAME } from "@/lib/site";

// 写真の共有ボタン: X・LINE・リンクのコピー。
// 端末の共有メニュー(Web Share API)が使えるとき(主にスマホ)は「その他」も出す。
// 共有先のスクリプトは読み込まず、公式の共有用 URL へのリンクにする(閲覧者の情報を外部に送らないため)

const noopSubscribe = () => () => {};

// サーバーでの描画とハイドレーションでは false、ブラウザでは実際に使えるかどうか
function useCanNativeShare() {
  return useSyncExternalStore(
    noopSubscribe,
    () => typeof navigator.share === "function",
    () => false,
  );
}

function XLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-3.5 w-3.5 fill-current">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

const BUTTON = "inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm";
const OUTLINE = `${BUTTON} border border-neutral-300 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800`;

export function ShareButtons({ url, title }: { url: string; title: string }) {
  // X・LINE の本文は写真の題名だけにする(サイト名を入れると、ドメイン名がリンクになって写真へのリンクと 2 つ並ぶため)。
  // 題名のない写真は本文なしで、写真へのリンクだけにする
  const textParam = title ? `&text=${encodeURIComponent(title)}` : "";
  const xHref = `https://x.com/intent/tweet?url=${encodeURIComponent(url)}${textParam}`;
  const lineHref = `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(url)}${textParam}`;
  // 端末の共有メニュー(「その他」)の title はメールの件名などに使われるので、題名がなければサイト名にする
  const shareTitle = title || SITE_NAME;

  const canNativeShare = useCanNativeShare();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // クリップボードが使えない環境(古いブラウザなど)では、手でコピーしてもらう
      window.prompt("この URL をコピーしてください", url);
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  }

  function nativeShare() {
    // 共有メニューを閉じたときも AbortError になるので、エラーは無視する
    navigator.share({ title: shareTitle, url }).catch(() => {});
  }

  return (
    <section aria-labelledby="share-heading" className="text-sm">
      <h2 id="share-heading" className="text-neutral-500">
        共有
      </h2>
      <div className="mt-1.5 flex flex-wrap gap-2">
        <a
          href={xHref}
          aria-label="X でポスト"
          target="_blank"
          rel="noopener noreferrer"
          className={`${BUTTON} bg-black text-white hover:bg-neutral-700 dark:border dark:border-neutral-700`}
        >
          <XLogo />
          ポスト
        </a>
        <a
          href={lineHref}
          target="_blank"
          rel="noopener noreferrer"
          className={`${BUTTON} bg-[#06C755] font-medium text-white hover:bg-[#05b34c]`}
        >
          LINE で送る
        </a>
        <button type="button" onClick={copyLink} className={OUTLINE} aria-live="polite">
          {copied ? "コピーしました" : "リンクをコピー"}
        </button>
        {canNativeShare && (
          <button type="button" onClick={nativeShare} className={OUTLINE}>
            その他
          </button>
        )}
      </div>
    </section>
  );
}
