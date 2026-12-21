import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

export default function config(phase: string): NextConfig {
  const isDev = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    output: "standalone", // fly.io 向けに最小構成の Docker イメージを作る
    images: { unoptimized: true }, // 縮小版は移行時に作って CDN から配信するので、サーバーでは変換しない
    cacheComponents: true,
    partialPrefetching: true,
    cacheLife: {
      // 写真データのキャッシュ期間。本番は 1 時間、開発中は取り込んだ写真がすぐ見えるよう数秒
      photos: isDev
        ? { stale: 0, revalidate: 1, expire: 60 }
        : { stale: 300, revalidate: 3600, expire: 86400 },
    },
    turbopack: {
      rules: {
        "*.css": {
          loaders: ["@tailwindcss/turbopack"],
          as: "*.css",
        },
      },
    },
  };
}
