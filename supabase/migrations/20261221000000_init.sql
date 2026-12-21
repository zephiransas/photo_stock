-- 写真・アルバムの基本スキーマ
-- 閲覧側は publishable(anon) キーで読み、RLS で公開写真だけに絞る。
-- 書き込みは移行スクリプト・管理系から secret(service_role) キーで行う(RLS をバイパス)。

create table public.photos (
  id          uuid primary key default gen_random_uuid(),
  flickr_id   bigint unique,                 -- Flickr からの移行時の重複防止
  title       text not null default '',
  description text not null default '',
  taken_at    timestamp,                     -- 撮影日時(カメラのローカル時刻なのでタイムゾーンなし)
  posted_at   timestamptz not null,          -- 投稿日時(フォトストリームの並び順)
  width       int not null,                  -- 回転補正後の元画像サイズ
  height      int not null,
  exif        jsonb not null default '{}',   -- 機材・撮影設定のみ(GPS は保存しない)
  tags        text[] not null default '{}',
  is_public   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index photos_stream_idx on public.photos (posted_at desc, id desc) where is_public;

create table public.albums (
  id             uuid primary key default gen_random_uuid(),
  flickr_id      bigint unique,
  title          text not null,
  description    text not null default '',
  cover_photo_id uuid references public.photos (id) on delete set null,
  position       int not null default 0,     -- アルバム一覧での並び順(小さいほど先)
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table public.album_photos (
  album_id uuid not null references public.albums (id) on delete cascade,
  photo_id uuid not null references public.photos (id) on delete cascade,
  position int not null,                     -- アルバム内の並び順
  primary key (album_id, photo_id),
  unique (album_id, position)
);

create index album_photos_photo_idx on public.album_photos (photo_id);

-- ---------------------------------------------------------------------------
-- RLS: 匿名ユーザーは公開写真と、それを含むアルバムだけ読める
-- ---------------------------------------------------------------------------
alter table public.photos enable row level security;
alter table public.albums enable row level security;
alter table public.album_photos enable row level security;

create policy "public photos are readable"
  on public.photos for select
  to anon, authenticated
  using (is_public);

create policy "albums are readable"
  on public.albums for select
  to anon, authenticated
  using (true);

create policy "album entries of public photos are readable"
  on public.album_photos for select
  to anon, authenticated
  using (exists (select 1 from public.photos p where p.id = photo_id and p.is_public));

grant select on public.photos, public.albums, public.album_photos to anon, authenticated;

-- ---------------------------------------------------------------------------
-- アルバム一覧用ビュー(呼び出し元の権限で実行するので RLS が効く)
-- 公開写真が 1 枚もないアルバムは出さない。カバーが非公開なら先頭の公開写真を使う。
-- ---------------------------------------------------------------------------
create view public.album_summaries
with (security_invoker = true) as
select
  a.id,
  a.title,
  a.description,
  a.position,
  a.created_at,
  count(p.id)::int as photo_count,
  coalesce(
    (select c.id from public.photos c where c.id = a.cover_photo_id and c.is_public),
    (select ap2.photo_id
       from public.album_photos ap2
       join public.photos p2 on p2.id = ap2.photo_id and p2.is_public
      where ap2.album_id = a.id
      order by ap2.position
      limit 1)
  ) as cover_photo_id
from public.albums a
join public.album_photos ap on ap.album_id = a.id
join public.photos p on p.id = ap.photo_id and p.is_public
group by a.id;

grant select on public.album_summaries to anon, authenticated;

-- ---------------------------------------------------------------------------
-- フォトストリーム(カーソル方式のページング)
-- ---------------------------------------------------------------------------
create function public.photo_stream(
  cursor_posted_at timestamptz default null,
  cursor_id uuid default null,
  page_size int default 60
)
returns setof public.photos
language sql
stable
security invoker
set search_path = ''
as $$
  select *
    from public.photos
   where is_public
     and (cursor_posted_at is null or (posted_at, id) < (cursor_posted_at, cursor_id))
   order by posted_at desc, id desc
   limit least(greatest(page_size, 1), 200)
$$;

-- 写真詳細ページの「前へ / 次へ」(フォトストリーム順)
create function public.photo_neighbors(target uuid)
returns table (newer_id uuid, older_id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  with t as (
    select posted_at, id from public.photos where id = target and is_public
  )
  select
    (select p.id from public.photos p, t
      where p.is_public and (p.posted_at, p.id) > (t.posted_at, t.id)
      order by p.posted_at, p.id
      limit 1),
    (select p.id from public.photos p, t
      where p.is_public and (p.posted_at, p.id) < (t.posted_at, t.id)
      order by p.posted_at desc, p.id desc
      limit 1)
$$;

grant execute on function public.photo_stream(timestamptz, uuid, int) to anon, authenticated;
grant execute on function public.photo_neighbors(uuid) to anon, authenticated;

-- updated_at の自動更新
create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger photos_updated_at before update on public.photos
  for each row execute function public.set_updated_at();
create trigger albums_updated_at before update on public.albums
  for each row execute function public.set_updated_at();
