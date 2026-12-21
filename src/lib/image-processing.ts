// 写真の縮小版生成と EXIF の読み取り。移行スクリプトとアップロード API で共有する。
// (スクリプトからも読み込むので "server-only" は付けない)
import exifr from "exifr";
import sharp from "sharp";
import { VARIANT_SIZES, type VariantSize } from "./images";

// fly.io の小さなマシンでも動くよう、libvips のキャッシュとスレッドを抑える
sharp.cache(false);
sharp.concurrency(1);

export type ExifSummary = {
  make?: string;
  model?: string;
  lens?: string;
  fNumber?: number;
  exposureTime?: number;
  iso?: number;
  focalLength?: number;
};

export type ProcessedImage = {
  width: number; // 回転補正後の元画像サイズ
  height: number;
  format: string; // sharp が判定した形式(jpeg, png など)
  variants: { size: VariantSize; body: Buffer }[];
  exif: ExifSummary;
  takenAt: string | null; // カメラのローカル時刻(タイムゾーンなし)
};

const EXIF_FIELDS = ["Make", "Model", "LensModel", "FNumber", "ExposureTime", "ISO", "FocalLength", "DateTimeOriginal"];

type ExifRaw = {
  Make?: string;
  Model?: string;
  LensModel?: string;
  FNumber?: number;
  ExposureTime?: number;
  ISO?: number;
  FocalLength?: number;
  DateTimeOriginal?: Date;
};

export async function readExif(buffer: Buffer): Promise<{ exif: ExifSummary; takenAt: string | null }> {
  try {
    const raw = ((await exifr.parse(buffer, { pick: EXIF_FIELDS })) ?? {}) as ExifRaw;
    const exif = Object.fromEntries(
      Object.entries({
        make: raw.Make?.trim(),
        model: raw.Model?.trim(),
        lens: raw.LensModel?.trim(),
        fNumber: raw.FNumber,
        exposureTime: raw.ExposureTime,
        iso: raw.ISO,
        focalLength: raw.FocalLength,
      }).filter(([, v]) => v !== undefined && v !== ""),
    ) as ExifSummary;
    // exifr はタイムゾーンなしの日時をローカル時刻の Date にするので、ローカル時刻として書き戻す
    const d = raw.DateTimeOriginal;
    const takenAt =
      d instanceof Date && !Number.isNaN(d.getTime())
        ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${d.toTimeString().slice(0, 8)}`
        : null;
    return { exif, takenAt };
  } catch {
    return { exif: {}, takenAt: null };
  }
}

/**
 * 長辺 640 / 1280 / 2048px の WebP を作る。メタデータは付けないので GPS も残らない。
 * 元画像のデコードは 1 回だけにして(JPEG は縮小デコードが効く)、2048px の中間画像から各サイズを作る。
 * 24MP の JPEG でメモリの増加は 60MB 程度。
 */
export async function processImage(buffer: Buffer): Promise<ProcessedImage> {
  const source = sharp(buffer, { autoOrient: true, failOn: "none" });
  const meta = await source.metadata();
  const width = meta.autoOrient?.width ?? meta.width;
  const height = meta.autoOrient?.height ?? meta.height;
  if (!width || !height || !meta.format) throw new Error("画像として読み込めません");

  const largest = VARIANT_SIZES[VARIANT_SIZES.length - 1];
  const { data, info } = await source
    .resize({ width: largest, height: largest, fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .raw({ depth: "uchar" })
    .toBuffer({ resolveWithObject: true });
  const rawInput = { raw: { width: info.width, height: info.height, channels: info.channels } };

  const variants: ProcessedImage["variants"] = [];
  for (const size of [...VARIANT_SIZES].reverse()) {
    const body = await sharp(data, rawInput)
      .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    variants.push({ size, body });
  }

  const { exif, takenAt } = await readExif(buffer);
  return { width, height, format: meta.format, variants, exif, takenAt };
}
