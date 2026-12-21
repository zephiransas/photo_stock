-- アップロード画面用: 写真をアルバムの末尾に追加する
-- 管理画面のサーバー処理(secret キー)からのみ呼ぶ
create function public.append_photo_to_album(p_album_id uuid, p_photo_id uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.album_photos (album_id, photo_id, position)
  select p_album_id, p_photo_id, coalesce(max(position) + 1, 0)
    from public.album_photos
   where album_id = p_album_id
  on conflict (album_id, photo_id) do nothing
$$;

revoke execute on function public.append_photo_to_album(uuid, uuid) from public, anon, authenticated;
grant execute on function public.append_photo_to_album(uuid, uuid) to service_role;
