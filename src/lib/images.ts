// 画像の保存場所と URL の組み立て。移行スクリプトとアプリで共有する。
// 縮小版は長辺のピクセル数で 3 サイズ作る。
export const VARIANT_SIZES = [640, 1280, 2048] as const;
export type VariantSize = (typeof VARIANT_SIZES)[number];

export function variantKey(photoId: string, size: VariantSize) {
  return `${photoId}/${size}.webp`;
}

export function originalKey(photoId: string, ext: string) {
  return `originals/${photoId}.${ext.toLowerCase()}`;
}

export function variantUrl(baseUrl: string, photoId: string, size: VariantSize) {
  return `${baseUrl.replace(/\/$/, "")}/${variantKey(photoId, size)}`;
}

// 長辺が size になるように縮小したときの幅(元より大きくはしない)
export function scaledWidth(width: number, height: number, size: number) {
  const longEdge = Math.max(width, height);
  if (longEdge <= size) return width;
  return Math.round((width * size) / longEdge);
}

export function srcSet(baseUrl: string, photoId: string, width: number, height: number) {
  return srcSetFrom(width, height, (size) => variantUrl(baseUrl, photoId, size));
}

// 縮小版の URL の作り方を渡して srcset を作る(非公開写真は署名付き URL を使うため)
export function srcSetFrom(width: number, height: number, urlFor: (size: VariantSize) => string) {
  // 元画像が小さいと同じ幅の候補が重なるので、幅ごとに最初の 1 つだけ残す
  const byWidth = new Map<number, string>();
  for (const size of VARIANT_SIZES) {
    const w = scaledWidth(width, height, size);
    if (!byWidth.has(w)) byWidth.set(w, urlFor(size));
  }
  return [...byWidth].map(([w, url]) => `${url} ${w}w`).join(", ");
}
