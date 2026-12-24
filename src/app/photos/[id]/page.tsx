import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { KeyboardNav } from "@/components/KeyboardNav";
import { PrivateBadge } from "@/components/PrivateBadge";
import { ShareButtons } from "@/components/ShareButtons";
import { DeletePhotoButton } from "@/components/admin/DeletePhotoButton";
import { getAdminIfSignedIn } from "@/lib/admin/auth";
import { getPrivatePhotoForAdmin } from "@/lib/admin/photos";
import { getPhoto, type ExifSummary } from "@/lib/photos";
import { photoUrl, SITE_NAME } from "@/lib/site";

export async function generateMetadata({ params }: PageProps<"/photos/[id]">): Promise<Metadata> {
  const { id } = await params;
  const photo = await getPhoto(id);
  if (!photo) return {};
  const title = photo.title || "写真";
  const description = photo.description || undefined;
  // X・LINE などで共有したときのプレビュー(OGP / Twitter カード)
  return {
    title,
    description,
    alternates: { canonical: `/photos/${photo.id}` },
    openGraph: {
      type: "article",
      siteName: SITE_NAME,
      url: `/photos/${photo.id}`,
      title,
      description,
      images: [photo.ogImage],
    },
    twitter: { card: "summary_large_image", title, description, images: [photo.ogImage.url] },
  };
}

function formatTakenAt(value: string) {
  // taken_at はタイムゾーンなしのカメラ時刻なので、そのまま表示する
  const [date, time] = value.split("T");
  return `${date.replaceAll("-", "/")} ${time?.slice(0, 5) ?? ""}`.trim();
}

function formatExif(exif: ExifSummary) {
  const camera = [exif.make, exif.model].filter(Boolean).join(" ");
  const settings = [
    exif.focalLength ? `${Math.round(exif.focalLength)}mm` : null,
    exif.fNumber ? `f/${exif.fNumber}` : null,
    exif.exposureTime
      ? exif.exposureTime >= 1
        ? `${exif.exposureTime}s`
        : `1/${Math.round(1 / exif.exposureTime)}s`
      : null,
    exif.iso ? `ISO ${exif.iso}` : null,
  ].filter(Boolean);
  return { camera, lens: exif.lens, settings: settings.join("  ") };
}

// 管理者でログインしているときだけ出す操作。ログイン状態はリクエストごとに読むので、Suspense の中で描画する
async function AdminActions({ photoId }: { photoId: string }) {
  const admin = await getAdminIfSignedIn();
  if (!admin) return null;
  return (
    <div className="border-t border-neutral-200 pt-3 dark:border-neutral-800">
      <DeletePhotoButton photoId={photoId} />
    </div>
  );
}

// 公開写真はキャッシュから。見つからなければ、管理者にだけ非公開写真を見せる
async function loadPhoto(id: string) {
  const photo = await getPhoto(id);
  if (photo) return photo;
  const admin = await getAdminIfSignedIn();
  return admin ? getPrivatePhotoForAdmin(id) : null;
}

async function PhotoView({ params }: Pick<PageProps<"/photos/[id]">, "params">) {
  const { id } = await params;
  const photo = await loadPhoto(id);
  if (!photo) notFound();

  // フォトストリームは新しい順なので、左(前)が新しい写真、右(次)が古い写真
  // (非公開写真では、非公開写真も含めた投稿日時の順)
  const prevHref = photo.newerId ? `/photos/${photo.newerId}` : null;
  const nextHref = photo.olderId ? `/photos/${photo.olderId}` : null;
  const exif = formatExif(photo.exif);

  return (
    <article>
      <KeyboardNav prevHref={prevHref} nextHref={nextHref} />
      <div className="-mx-4 flex justify-center bg-neutral-100 px-4 py-4 dark:bg-neutral-900">
        {/* eslint-disable-next-line @next/next/no-img-element -- 縮小版は CDN から直接配信する */}
        <img
          src={photo.largeSrc}
          srcSet={photo.srcSet}
          sizes="(min-width: 1280px) 1248px, 100vw"
          width={photo.width}
          height={photo.height}
          alt={photo.title}
          className="h-auto max-h-[80vh] w-auto max-w-full object-contain"
        />
      </div>

      <nav className="mt-3 flex justify-between text-sm">
        {prevHref ? (
          <Link href={prevHref} className="hover:underline">
            ← 新しい写真
          </Link>
        ) : (
          <span />
        )}
        {nextHref ? (
          <Link href={nextHref} className="hover:underline">
            古い写真 →
          </Link>
        ) : (
          <span />
        )}
      </nav>

      <div className="mt-6 grid gap-8 md:grid-cols-[1fr_18rem]">
        <div>
          <h1 className={photo.title ? "text-2xl font-semibold" : "sr-only"}>{photo.title || "無題の写真"}</h1>
          {!photo.isPublic && <PrivateBadge className={photo.title ? "mt-2" : ""} />}
          {photo.description && (
            <p className="mt-3 whitespace-pre-line text-neutral-700 dark:text-neutral-300">
              {photo.description}
            </p>
          )}
          {photo.tags.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-2 text-sm">
              {photo.tags.map((tag) => (
                <li key={tag} className="rounded bg-neutral-100 px-2 py-0.5 dark:bg-neutral-800">
                  #{tag}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-6">
          <dl className="space-y-3 text-sm">
            {photo.takenAt && (
              <div>
                <dt className="text-neutral-500">撮影日時</dt>
                <dd>{formatTakenAt(photo.takenAt)}</dd>
              </div>
            )}
            {(exif.camera || exif.lens || exif.settings) && (
              <div>
                <dt className="text-neutral-500">撮影情報</dt>
                {exif.camera && <dd>{exif.camera}</dd>}
                {exif.lens && <dd>{exif.lens}</dd>}
                {exif.settings && <dd className="whitespace-pre">{exif.settings}</dd>}
              </div>
            )}
            {photo.albums.length > 0 && (
              <div>
                <dt className="text-neutral-500">アルバム</dt>
                {photo.albums.map((album) => (
                  <dd key={album.id}>
                    <Link href={`/albums/${album.id}`} className="hover:underline">
                      {album.title}
                    </Link>
                  </dd>
                ))}
              </div>
            )}
          </dl>
          {/* 非公開写真は管理者にしか見えないので、共有ボタンは出さない */}
          {photo.isPublic && <ShareButtons url={photoUrl(photo.id)} title={photo.title} />}
          <Suspense fallback={null}>
            <AdminActions photoId={photo.id} />
          </Suspense>
        </div>
      </div>
    </article>
  );
}

export default function PhotoPage({ params }: PageProps<"/photos/[id]">) {
  return (
    <Suspense fallback={<div className="h-[80vh] animate-pulse bg-neutral-100 dark:bg-neutral-900" />}>
      <PhotoView params={params} />
    </Suspense>
  );
}
