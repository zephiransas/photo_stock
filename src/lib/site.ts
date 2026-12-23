// サイトの名前と URL。共有ボタン・OGP・canonical で使う(サーバーとブラウザの両方から読み込む)。
// ローカル開発でも共有用の URL は本番のものになる
export const SITE_NAME = "photo.zephiransas.com";
export const SITE_URL = "https://photo.zephiransas.com";

export function photoUrl(photoId: string) {
  return `${SITE_URL}/photos/${photoId}`;
}
