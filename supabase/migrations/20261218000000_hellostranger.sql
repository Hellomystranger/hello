create extension if not exists pgcrypto;

create table public.anonymous_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  public_id text not null unique,
  created_at timestamptz not null default now(),
  banned_until timestamptz
);

create table public.chat_rooms (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

create table public.chat_participants (
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (room_id, user_id)
);

create table public.chat_queue (
  user_id uuid primary key references auth.users(id) on delete cascade,
  interests text[] not null default '{}',
  connection_id text not null,
  joined_at timestamptz not null default now()
);

create table public.user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);

create table public.user_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reported_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  status text not null default 'open',
  created_at timestamptz not null default now()
);

create table public.chat_send_windows (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  count integer not null default 0
);

create index chat_rooms_active_idx on public.chat_rooms(ended_at, created_at);
create index chat_participants_user_idx on public.chat_participants(user_id, left_at);
create index chat_queue_joined_idx on public.chat_queue(joined_at);

alter table public.anonymous_profiles enable row level security;
alter table public.chat_rooms enable row level security;
alter table public.chat_participants enable row level security;
alter table public.chat_queue enable row level security;
alter table public.user_blocks enable row level security;
alter table public.user_reports enable row level security;

create policy "Users can view own profile"
  on public.anonymous_profiles for select using (id = auth.uid());
create policy "Users can view own participant record"
  on public.chat_participants for select using (user_id = auth.uid());
create policy "Users can view own queue record"
  on public.chat_queue for select using (user_id = auth.uid());
create policy "Users can view own blocks"
  on public.user_blocks for select using (blocker_id = auth.uid());

create or replace function public.ensure_anonymous_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.anonymous_profiles(id, public_id)
  values (new.id, 'Stranger-' || upper(substr(replace(new.id::text, '-', ''), 1, 6)))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists ensure_anonymous_profile on auth.users;
create trigger ensure_anonymous_profile
  after insert on auth.users
  for each row execute function public.ensure_anonymous_profile();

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
  if v_user is null then return jsonb_build_object('error', 'unauthenticated'); end if;

  if exists (
    select 1 from public.anonymous_profiles
    where id = v_user and banned_until is not null and banned_until > now()
  ) then
    return jsonb_build_object('error', 'banned');
  end if;

  perform pg_advisory_xact_lock(hashtext('hellostranger-matching'));

  if exists (
    select 1
    from public.chat_participants cp
    join public.chat_rooms r on r.id = cp.room_id
    where cp.user_id = v_user and cp.left_at is null and r.ended_at is null
  ) then
    return jsonb_build_object('error', 'already_in_room');
  end if;

  delete from public.chat_queue where joined_at < now() - interval '10 minutes';
  delete from public.chat_queue where user_id = v_user;
  insert into public.chat_queue(user_id, interests, connection_id)
  values (v_user, coalesce(p_interests, '{}'), left(coalesce(p_connection_id, ''), 64))
  on conflict (user_id) do update set
    interests = excluded.interests,
    connection_id = excluded.connection_id,
    joined_at = now();

  select q.user_id into v_candidate
  from public.chat_queue q
  where q.user_id <> v_user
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
  if v_user is null then return jsonb_build_object('status', 'none'); end if;

  select cp.room_id into v_room
  from public.chat_participants cp
  join public.chat_rooms r on r.id = cp.room_id
  where cp.user_id = v_user and cp.left_at is null and r.ended_at is null
  order by r.created_at desc limit 1;

  if v_room is null then return jsonb_build_object('status', 'none'); end if;

  select cp.user_id into v_partner
  from public.chat_participants cp
  where cp.room_id = v_room and cp.user_id <> v_user and cp.left_at is null;

  select public_id into v_public_id
  from public.anonymous_profiles where id = v_partner;

  return jsonb_build_object(
    'status', 'matched',
    'room_id', v_room,
    'stranger_id', v_public_id
  );
end;
$$;

create or replace function public.end_chat(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_user uuid := auth.uid();
begin
  if not exists (
    select 1 from public.chat_participants
    where room_id = p_room_id and user_id = v_user
  ) then
    raise exception 'Unauthorized room';
  end if;

  update public.chat_participants set left_at = coalesce(left_at, now()) where room_id = p_room_id;
  update public.chat_rooms set ended_at = coalesce(ended_at, now()) where id = p_room_id;
end;
$$;

create or replace function public.block_chat_partner(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_partner uuid;
begin
  select cp.user_id into v_partner
  from public.chat_participants cp
  where cp.room_id = p_room_id and cp.user_id <> v_user and cp.left_at is null;

  if v_partner is not null then
    insert into public.user_blocks(blocker_id, blocked_id)
    values (v_user, v_partner)
    on conflict do nothing;
  end if;
  perform public.end_chat(p_room_id);
end;
$$;

create or replace function public.report_chat_partner(p_room_id uuid, p_category text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_partner uuid;
begin
  select cp.user_id into v_partner
  from public.chat_participants cp
  where cp.room_id = p_room_id and cp.user_id <> v_user and cp.left_at is null;
  if v_partner is null then raise exception 'No partner available'; end if;

  insert into public.user_reports(reporter_id, reported_id, category)
  values (v_user, v_partner, left(coalesce(p_category, 'Other'), 64));
end;
$$;

create or replace function public.consume_message_token(p_room_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_window public.chat_send_windows%rowtype;
begin
  if not exists (
    select 1 from public.chat_participants cp
    join public.chat_rooms r on r.id = cp.room_id
    where cp.room_id = p_room_id and cp.user_id = v_user
      and cp.left_at is null and r.ended_at is null
  ) then
    return false;
  end if;

  select * into v_window
  from public.chat_send_windows
  where user_id = v_user
  for update;

  if not found or v_window.window_started_at < now() - interval '10 seconds' then
    insert into public.chat_send_windows(user_id, window_started_at, count)
    values (v_user, now(), 1)
    on conflict (user_id) do update set window_started_at = now(), count = 1;
    return true;
  end if;

  if v_window.count >= 20 then return false; end if;

  update public.chat_send_windows set count = count + 1 where user_id = v_user;
  return true;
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
    'connectedUsers',
      (select count(*)::int from public.chat_queue) +
      (select count(distinct cp.user_id)::int
       from public.chat_participants cp
       join public.chat_rooms r on r.id = cp.room_id
       where cp.left_at is null and r.ended_at is null),
    'waitingUsers', (select count(*)::int from public.chat_queue),
    'activeRooms', (
      select count(*)::int from public.chat_rooms where ended_at is null
    )
  );
$$;

grant execute on function public.join_chat_queue(text[], text) to anon, authenticated;
grant execute on function public.get_active_room() to anon, authenticated;
grant execute on function public.end_chat(uuid) to anon, authenticated;
grant execute on function public.block_chat_partner(uuid) to anon, authenticated;
grant execute on function public.report_chat_partner(uuid, text) to anon, authenticated;
grant execute on function public.consume_message_token(uuid) to anon, authenticated;
grant execute on function public.get_chat_stats() to anon, authenticated;

create or replace function public.cancel_chat_search()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Unauthenticated';
  end if;
  delete from public.chat_queue where user_id = auth.uid();
end;
$$;

grant execute on function public.cancel_chat_search() to anon, authenticated;

create or replace function public.get_admin_dashboard()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.jwt()->'app_metadata'->>'is_admin', 'false') <> 'true' then
    raise exception 'Unauthorized';
  end if;

  return jsonb_build_object(
    'totalVisitors', (select count(*)::int from public.anonymous_profiles),
    'connectedUsers', (
      select count(*)::int
      from public.chat_queue
    ) + (
      select count(distinct cp.user_id)::int
      from public.chat_participants cp
      join public.chat_rooms r on r.id = cp.room_id
      where cp.left_at is null and r.ended_at is null
    ),
    'waitingUsers', (select count(*)::int from public.chat_queue),
    'activeRooms', (select count(*)::int from public.chat_rooms where ended_at is null),
    'totalConversations', (select count(*)::int from public.chat_rooms),
    'reports', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id,
        'reportedId', p.public_id,
        'category', r.category,
        'status', r.status,
        'createdAt', r.created_at
      ) order by r.created_at desc), '[]'::jsonb)
      from public.user_reports r
      join public.anonymous_profiles p on p.id = r.reported_id
    ),
    'bannedUsers', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'publicId', public_id,
        'until', banned_until
      )), '[]'::jsonb)
      from public.anonymous_profiles
      where banned_until is not null and banned_until > now()
    )
  );
end;
$$;

grant execute on function public.get_admin_dashboard() to authenticated;
