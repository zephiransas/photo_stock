import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone", // fly.io 向けに最小構成の Docker イメージを作る
  images: { unoptimized: true }, // 縮小版は移行時に作って CDN から配信するので、サーバーでは変換しない
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
