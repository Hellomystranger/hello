create table if not exists public.chat_presence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  connection_id text not null,
  last_seen_at timestamptz not null default now()
);

create index if not exists chat_presence_last_seen_idx
  on public.chat_presence(last_seen_at);

alter table public.chat_presence enable row level security;

create or replace function public.heartbeat_chat_presence(p_connection_id text default '')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Unauthenticated';
  end if;

  insert into public.chat_presence(user_id, connection_id, last_seen_at)
  values (v_user, left(coalesce(p_connection_id, ''), 64), now())
  on conflict (user_id) do update set
    connection_id = excluded.connection_id,
    last_seen_at = now();

  delete from public.chat_queue
  where joined_at < now() - interval '45 seconds';
end;
$$;

create or replace function public.leave_chat_presence()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_room uuid;
begin
  delete from public.chat_presence where user_id = v_user;
  delete from public.chat_queue where user_id = v_user;

  select cp.room_id into v_room
  from public.chat_participants cp
  join public.chat_rooms r on r.id = cp.room_id
  where cp.user_id = v_user
    and cp.left_at is null
    and r.ended_at is null
  limit 1;

  if v_room is not null then
    update public.chat_participants
    set left_at = coalesce(left_at, now())
    where room_id = v_room;
    update public.chat_rooms
    set ended_at = coalesce(ended_at, now())
    where id = v_room;
  end if;
end;
$$;

grant execute on function public.heartbeat_chat_presence(text) to anon, authenticated;
grant execute on function public.leave_chat_presence() to anon, authenticated;

create or replace function public.join_chat_queue(p_interests text[] default '{}', p_connection_id text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_candidate uuid;
  v_room uuid;
  v_public_id text;
begin
  if v_user is null then
    return jsonb_build_object('error', 'unauthenticated');
  end if;

  insert into public.chat_presence(user_id, connection_id, last_seen_at)
  values (v_user, left(coalesce(p_connection_id, ''), 64), now())
  on conflict (user_id) do update set
    connection_id = excluded.connection_id,
    last_seen_at = now();

  if exists (
    select 1 from public.anonymous_profiles
    where id = v_user and banned_until is not null and banned_until > now()
  ) then
    return jsonb_build_object('error', 'banned');
  end if;

  perform pg_advisory_xact_lock(hashtext('hellostranger-matching'));

  delete from public.chat_queue
  where joined_at < now() - interval '45 seconds';

  delete from public.chat_queue
  where user_id in (
    select q.user_id
    from public.chat_queue q
    left join public.chat_presence p on p.user_id = q.user_id
    where p.user_id is null or p.last_seen_at < now() - interval '20 seconds'
  );

  if exists (
    select 1
    from public.chat_participants cp
    join public.chat_rooms r on r.id = cp.room_id
    where cp.user_id = v_user
      and cp.left_at is null
      and r.ended_at is null
  ) then
    return jsonb_build_object('error', 'already_in_room');
  end if;

  delete from public.chat_queue where user_id = v_user;
  insert into public.chat_queue(user_id, interests, connection_id)
  values (v_user, coalesce(p_interests, '{}'), left(coalesce(p_connection_id, ''), 64))
  on conflict (user_id) do update set
    interests = excluded.interests,
    connection_id = excluded.connection_id,
    joined_at = now();

  select q.user_id into v_candidate
  from public.chat_queue q
  join public.chat_presence p on p.user_id = q.user_id
  where q.user_id <> v_user
    and p.last_seen_at >= now() - interval '20 seconds'
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = v_user and b.blocked_id = q.user_id)
         or (b.blocker_id = q.user_id and b.blocked_id = v_user)
    )
  order by
    case when cardinality(p_interests) > 0
      then (select count(*) from unnest(q.interests) i where i = any(p_interests))
      else 0
    end desc,
    q.joined_at asc
  limit 1;

  if v_candidate is null then
    return jsonb_build_object('status', 'searching');
  end if;

  v_room := gen_random_uuid();
  insert into public.chat_rooms(id) values (v_room);
  insert into public.chat_participants(room_id, user_id) values
    (v_room, v_user),
    (v_room, v_candidate);
  delete from public.chat_queue where user_id in (v_user, v_candidate);

  select public_id into v_public_id
  from public.anonymous_profiles where id = v_candidate;

  return jsonb_build_object(
    'status', 'matched',
    'room_id', v_room,
    'stranger_id', v_public_id
  );
end;
$$;

create or replace function public.get_active_room()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_room uuid;
  v_partner uuid;
  v_public_id text;
begin
  if v_user is null then
    return jsonb_build_object('status', 'none');
  end if;

  update public.chat_presence
  set last_seen_at = now()
  where user_id = v_user;

  select cp.room_id into v_room
  from public.chat_participants cp
  join public.chat_rooms r on r.id = cp.room_id
  where cp.user_id = v_user
    and cp.left_at is null
    and r.ended_at is null
  order by r.created_at desc
  limit 1;

  if v_room is null then
    return jsonb_build_object('status', 'none');
  end if;

  select cp.user_id into v_partner
  from public.chat_participants cp
  where cp.room_id = v_room
    and cp.user_id <> v_user
    and cp.left_at is null;

  if not exists (
    select 1
    from public.chat_presence p
    where p.user_id = v_partner
      and p.last_seen_at >= now() - interval '20 seconds'
  ) then
    update public.chat_participants
    set left_at = coalesce(left_at, now())
    where room_id = v_room;
    update public.chat_rooms
    set ended_at = coalesce(ended_at, now())
    where id = v_room;
    return jsonb_build_object('status', 'none', 'reason', 'stranger_left');
  end if;

  select public_id into v_public_id
  from public.anonymous_profiles
  where id = v_partner;

  return jsonb_build_object(
    'status', 'matched',
    'room_id', v_room,
    'stranger_id', v_public_id
  );
end;
$$;

create or replace function public.get_chat_stats()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'connectedUsers', (
      select count(*)::int
      from public.chat_presence
      where last_seen_at >= now() - interval '20 seconds'
    ),
    'waitingUsers', (
      select count(*)::int
      from public.chat_queue q
      join public.chat_presence p on p.user_id = q.user_id
      where p.last_seen_at >= now() - interval '20 seconds'
    ),
    'activeRooms', (
      select count(*)::int
      from public.chat_rooms
      where ended_at is null
    )
  );
$$;

grant execute on function public.join_chat_queue(text[], text) to anon, authenticated;
grant execute on function public.get_active_room() to anon, authenticated;
grant execute on function public.get_chat_stats() to anon, authenticated;
