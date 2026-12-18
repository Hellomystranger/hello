create or replace function public.get_chat_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_waiting integer;
  v_active_rooms integer;
  v_connected integer;
begin
  delete from public.chat_queue
  where joined_at < now() - interval '45 seconds';

  delete from public.chat_presence
  where last_seen_at < now() - interval '20 seconds';

  update public.chat_participants cp
  set left_at = coalesce(cp.left_at, now())
  from public.chat_rooms r
  where cp.room_id = r.id
    and cp.left_at is null
    and r.ended_at is null
    and not exists (
      select 1
      from public.chat_presence p
      where p.user_id = cp.user_id
    );

  update public.chat_rooms r
  set ended_at = now()
  where r.ended_at is null
    and exists (
      select 1
      from public.chat_participants cp
      where cp.room_id = r.id
        and cp.left_at is not null
    );

  select count(distinct q.user_id)
  into v_waiting
  from public.chat_queue q
  join public.chat_presence p on p.user_id = q.user_id;

  select count(distinct r.id)
  into v_active_rooms
  from public.chat_rooms r
  where r.ended_at is null
    and exists (
      select 1
      from public.chat_participants cp
      join public.chat_presence p on p.user_id = cp.user_id
      where cp.room_id = r.id
        and cp.left_at is null
    );

  select count(distinct u.user_id)
  into v_connected
  from (
    select q.user_id
    from public.chat_queue q
    join public.chat_presence p on p.user_id = q.user_id

    union

    select cp.user_id
    from public.chat_participants cp
    join public.chat_rooms r on r.id = cp.room_id
    join public.chat_presence p on p.user_id = cp.user_id
    where cp.left_at is null
      and r.ended_at is null
  ) u;

  return jsonb_build_object(
    'connectedUsers', coalesce(v_connected, 0),
    'waitingUsers', coalesce(v_waiting, 0),
    'activeRooms', coalesce(v_active_rooms, 0)
  );
end;
$$;

grant execute on function public.get_chat_stats() to anon, authenticated;
