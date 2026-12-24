# syntax=docker/dockerfile:1
FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable

FROM base AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:24-slim AS runner
WORKDIR /app
# glibc の標準のメモリ割り当ては、sharp(libvips)で大きな画像を続けて処理すると断片化してメモリが戻らない。
# 写真を続けてアップロードすると 512MB のマシンでメモリ不足になったので、sharp の推奨どおり jemalloc を使う。
# (ライブラリの場所は CPU の種類で変わるので、決まった場所にリンクを作る)
RUN apt-get update \
  && apt-get install -y --no-install-recommends libjemalloc2 \
  && rm -rf /var/lib/apt/lists/* \
  && ln -s "/usr/lib/$(uname -m)-linux-gnu/libjemalloc.so.2" /usr/local/lib/libjemalloc.so.2 \
  && test -e /usr/local/lib/libjemalloc.so.2
# 使い終わったメモリをすぐ OS に返す(background_thread: 裏で返す、dirty_decay_ms: 1 秒で返す、
# muzzy_decay_ms: 0 で即返す、narenas: CPU 1 個なので割り当て領域を 2 つに絞る)。
# 45MP の JPEG を 60 枚続けて処理して、glibc では 460MB まで増え続けたのが 270MB 以下で横ばいになった
ENV LD_PRELOAD=/usr/local/lib/libjemalloc.so.2 \
  MALLOC_CONF=background_thread:true,dirty_decay_ms:1000,muzzy_decay_ms:0,narenas:2
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN useradd --system --uid 1001 nextjs
COPY --from=build --chown=nextjs /app/.next/standalone ./
COPY --from=build --chown=nextjs /app/.next/static ./.next/static
COPY --from=build --chown=nextjs /app/public ./public
USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
