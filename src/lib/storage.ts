// 画像の保存(S3 互換ストレージ)。移行スクリプトとアップロード API で共有する。
// (スクリプトからも読み込むので "server-only" は付けない)
import { PutObjectCommand, S3Client, type StorageClass } from "@aws-sdk/client-s3";
import { originalKey, variantKey, type VariantSize } from "./images";

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  tif: "image/tiff",
  tiff: "image/tiff",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
};

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`環境変数 ${name} が設定されていません`);
  return value;
}

export type PhotoStorage = ReturnType<typeof createStorageFromEnv>;

export function createStorageFromEnv() {
  const s3 = new S3Client({
    region: requireEnv("S3_REGION"),
    endpoint: process.env.S3_ENDPOINT || undefined, // Cloudflare R2 やローカルの Supabase Storage を使う場合だけ指定
    forcePathStyle: Boolean(process.env.S3_ENDPOINT),
    credentials: {
      accessKeyId: requireEnv("S3_ACCESS_KEY_ID"),
      secretAccessKey: requireEnv("S3_SECRET_ACCESS_KEY"),
    },
  });
  const publicBucket = requireEnv("PUBLIC_BUCKET");
  const privateBucket = requireEnv("PRIVATE_BUCKET");
  const originalStorageClass = (process.env.ORIGINAL_STORAGE_CLASS || undefined) as StorageClass | undefined;

  return {
    /**
     * 元画像を非公開バケットに、縮小版を公開バケットに保存する。
     * 非公開写真の縮小版は公開バケットに置かず、非公開バケットの variants/ 以下に置く。
     */
    async putPhoto(
      photoId: string,
      isPublic: boolean,
      original: { body: Buffer; ext: string },
      variants: { size: VariantSize; body: Buffer }[],
    ) {
      const ext = original.ext.toLowerCase();
      await Promise.all([
        s3.send(
          new PutObjectCommand({
            Bucket: privateBucket,
            Key: originalKey(photoId, ext),
            Body: original.body,
            ContentType: CONTENT_TYPES[ext] ?? "application/octet-stream",
            StorageClass: originalStorageClass,
          }),
        ),
        ...variants.map(({ size, body }) =>
          s3.send(
            new PutObjectCommand({
              Bucket: isPublic ? publicBucket : privateBucket,
              Key: isPublic ? variantKey(photoId, size) : `variants/${variantKey(photoId, size)}`,
              Body: body,
              ContentType: "image/webp",
              CacheControl: "public, max-age=31536000, immutable",
            }),
          ),
        ),
      ]);
    },
  };
}
