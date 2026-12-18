create or replace function public.get_chat_stats()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  with active_presence as (
    select distinct user_id
    from public.chat_presence
    where last_seen_at >= now() - interval '20 seconds'
  ),
  active_waiting as (
    select distinct q.user_id
    from public.chat_queue q
    join active_presence p on p.user_id = q.user_id
  ),
  active_chats as (
    select distinct cp.user_id
    from public.chat_participants cp
    join public.chat_rooms r on r.id = cp.room_id
    join active_presence p on p.user_id = cp.user_id
    where cp.left_at is null
      and r.ended_at is null
  )
  select jsonb_build_object(
    'connectedUsers', (
      select count(*)::int
      from (
        select user_id from active_waiting
        union
        select user_id from active_chats
      ) active_users
    ),
    'waitingUsers', (
      select count(*)::int
      from active_waiting
    ),
    'activeRooms', (
      select count(*)::int
      from public.chat_rooms r
      where r.ended_at is null
        and exists (
          select 1
          from public.chat_participants cp
          join active_presence p on p.user_id = cp.user_id
          where cp.room_id = r.id
            and cp.left_at is null
        )
    )
  );
$$;

grant execute on function public.get_chat_stats() to anon, authenticated;
