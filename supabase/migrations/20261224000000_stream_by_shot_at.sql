-- フォトストリームを撮影日時の新しい順にする(撮影日ごとに見出しを付けるため)。
--
-- 並べ替えには shot_at(撮影日時。なければ投稿日時を日本時間にしたもの)を使う。
-- taken_at はカメラのローカル時刻(タイムゾーンなし)なので、投稿日時も日本時間のタイムゾーンなしにそろえる。
--
-- これまでの photo_stream / photo_neighbors(投稿日時の順)は、このマイグレーションを反映してから
-- 新しいアプリをデプロイするまでの間も今のアプリが動くように残しておく(後で消す)。

alter table public.photos
  add column shot_at timestamp
  generated always as (coalesce(taken_at, timezone('Asia/Tokyo', posted_at))) stored;

comment on column public.photos.shot_at is
  '撮影日時(なければ投稿日時を日本時間にしたもの)。フォトストリームの並びと日付の見出しに使う';

-- 公開のフォトストリーム(公開写真だけ)と、管理者の前後の移動(非公開写真も含む)の両方で使うので、部分インデックスにしない
create index photos_shot_idx on public.photos (shot_at desc, id desc);

-- フォトストリーム(カーソル方式のページング)。撮影日時の新しい順
create function public.photo_timeline(
  cursor_shot_at timestamp default null,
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
     and (cursor_shot_at is null or (shot_at, id) < (cursor_shot_at, cursor_id))
   order by shot_at desc, id desc
   limit least(greatest(page_size, 1), 200)
$$;

-- 写真詳細ページの「新しい写真 / 古い写真」(フォトストリームの順)。
-- 公開・非公開の絞り込みは RLS に任せる(公開用のキーでは公開写真だけ、secret キーでは非公開写真も含めた並びになる)
create function public.photo_timeline_neighbors(target uuid)
returns table (newer_id uuid, older_id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  with t as (
    select shot_at, id from public.photos where id = target
  )
  select
    (select p.id from public.photos p, t
      where (p.shot_at, p.id) > (t.shot_at, t.id)
      order by p.shot_at, p.id
      limit 1),
    (select p.id from public.photos p, t
      where (p.shot_at, p.id) < (t.shot_at, t.id)
      order by p.shot_at desc, p.id desc
      limit 1)
$$;

grant execute on function public.photo_timeline(timestamp, uuid, int) to anon, authenticated, service_role;
grant execute on function public.photo_timeline_neighbors(uuid) to anon, authenticated, service_role;
