import "server-only";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { VARIANT_SIZES } from "@/lib/images";
import type { VariantUrl } from "@/lib/photos";
import { createS3ClientFromEnv, privateVariantKey } from "@/lib/storage";

// 非公開写真の縮小版は非公開バケットにあり CDN を通らないので、期限付きの署名 URL で表示する。
// 管理者だと確かめた後にだけ使う(URL を知っていれば期限まで誰でも見られるため)。
//
// 署名の時刻を 1 時間単位に切り捨てて、同じ 1 時間のうちは同じ URL にする(ブラウザのキャッシュが効くように)。
// 有効期限は 2 時間なので、ページを開いてから少なくとも 1 時間は表示できる。
const WINDOW_MS = 60 * 60 * 1000;
const EXPIRES_IN_SECONDS = 2 * 60 * 60;

let client: ReturnType<typeof createS3ClientFromEnv> | null = null;

export async function privateVariantUrls(photoIds: string[]): Promise<Map<string, VariantUrl>> {
  client ??= createS3ClientFromEnv();
  const s3 = client;
  const bucket = process.env.PRIVATE_BUCKET;
  if (!bucket) throw new Error("環境変数 PRIVATE_BUCKET が設定されていません");
  const signingDate = new Date(Math.floor(Date.now() / WINDOW_MS) * WINDOW_MS);

  // 署名は手元の計算だけで、S3 への通信はない
  const entries = await Promise.all(
    [...new Set(photoIds)].map(async (id) => {
      const urls = await Promise.all(
        VARIANT_SIZES.map((size) =>
          getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: privateVariantKey(id, size) }), {
            expiresIn: EXPIRES_IN_SECONDS,
            signingDate,
          }),
        ),
      );
      const bySize = new Map(VARIANT_SIZES.map((size, i) => [size, urls[i]]));
      const urlFor: VariantUrl = (size) => bySize.get(size)!;
      return [id, urlFor] as const;
    }),
  );
  return new Map(entries);
}
