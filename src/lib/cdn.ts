import "server-only";
import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";

// 縮小版は CloudFront に最長 1 年キャッシュされる(immutable)ので、写真を消したらキャッシュも消す。
// CLOUDFRONT_DISTRIBUTION_ID が空なら何もしない(ローカル開発では CDN を使わない)。
// 無効化はパス 1,000 件/月まで無料。写真 1 枚につき "/<id>/*" の 1 件を使う。
export async function invalidatePhotoImages(photoId: string) {
  const distributionId = process.env.CLOUDFRONT_DISTRIBUTION_ID;
  if (!distributionId) return;

  const client = new CloudFrontClient({
    region: "us-east-1", // CloudFront の API はグローバル(リージョンは何でもよい)
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "",
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "",
    },
  });
  await client.send(
    new CreateInvalidationCommand({
      DistributionId: distributionId,
      InvalidationBatch: {
        CallerReference: `delete-${photoId}-${Date.now()}`,
        Paths: { Quantity: 1, Items: [`/${photoId}/*`] },
      },
    }),
  );
}
