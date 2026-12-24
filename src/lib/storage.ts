// 画像の保存(S3 互換ストレージ)。移行スクリプトとアップロード API で共有する。
// (スクリプトからも読み込むので "server-only" は付けない)
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type StorageClass,
} from "@aws-sdk/client-s3";
import { originalKey, VARIANT_SIZES, variantKey, type VariantSize } from "./images";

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

export function createS3ClientFromEnv() {
  return new S3Client({
    region: requireEnv("S3_REGION"),
    endpoint: process.env.S3_ENDPOINT || undefined, // Cloudflare R2 やローカルの Supabase Storage を使う場合だけ指定
    forcePathStyle: Boolean(process.env.S3_ENDPOINT),
    credentials: {
      accessKeyId: requireEnv("S3_ACCESS_KEY_ID"),
      secretAccessKey: requireEnv("S3_SECRET_ACCESS_KEY"),
    },
  });
}

// 非公開写真の縮小版の置き場所(非公開バケットの中)
export function privateVariantKey(photoId: string, size: VariantSize) {
  return `variants/${variantKey(photoId, size)}`;
}

export function createStorageFromEnv() {
  const s3 = createS3ClientFromEnv();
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
              Key: isPublic ? variantKey(photoId, size) : privateVariantKey(photoId, size),
              Body: body,
              ContentType: "image/webp",
              CacheControl: "public, max-age=31536000, immutable",
            }),
          ),
        ),
      ]);
    },

    /**
     * 写真の元画像と縮小版をすべて消す。
     * 元画像の拡張子は DB に持っていないので、非公開バケットを originals/<id>. で探して消す。
     * 非公開バケットはバージョニングが有効なので、消した版も 90 日間は S3 から戻せる。
     */
    async deletePhoto(photoId: string, isPublic: boolean) {
      // originalKey(id, "") は "originals/<id>." になる
      const listed = await s3.send(new ListObjectsV2Command({ Bucket: privateBucket, Prefix: originalKey(photoId, "") }));
      const originals = (listed.Contents ?? []).flatMap((o) => (o.Key ? [o.Key] : []));
      const variants = VARIANT_SIZES.map((size) => variantKey(photoId, size));

      const batches = [
        {
          bucket: privateBucket,
          keys: isPublic ? originals : [...originals, ...VARIANT_SIZES.map((size) => privateVariantKey(photoId, size))],
        },
        ...(isPublic ? [{ bucket: publicBucket, keys: variants }] : []),
      ];
      for (const { bucket, keys } of batches) {
        if (keys.length === 0) continue;
        const res = await s3.send(
          new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }),
        );
        if (res.Errors?.length) {
          throw new Error(`画像の削除に失敗しました: ${res.Errors.map((e) => `${e.Key} ${e.Code}`).join(", ")}`);
        }
      }
    },
  };
}
