// アップロードの制限(画面と API で共有する)
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

// 受け付ける形式。HEIC は sharp の標準ビルドで読めないため対象外
export const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/tiff", "image/avif", "image/gif"];
export const ACCEPTED_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".avif", ".gif"];
