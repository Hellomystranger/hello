create table if not exists public.app_settings (
  id boolean primary key default true,
  max_message_length integer not null default 1000,
  message_limit_window_seconds integer not null default 10,
  message_limit_count integer not null default 20,
  matching_timeout_seconds integer not null default 60,
  maintenance_mode boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into public.app_settings(id)
values (true)
on conflict (id) do nothing;

create table if not exists public.chat_message_dedup (
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid not null,
  expires_at timestamptz not null,
  primary key (room_id, user_id, message_id)
);

create index if not exists chat_message_dedup_expiry_idx
  on public.chat_message_dedup(expires_at);

alter table public.app_settings enable row level security;
alter table public.chat_message_dedup enable row level security;

create or replace function public.send_chat_message(
  p_room_id uuid,
  p_message_id uuid,
  p_message text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_limit integer;
  v_max_length integer;
  v_clean text;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'error', 'unauthenticated');
  end if;

  if not exists (
    select 1
    from public.chat_participants cp
    join public.chat_rooms r on r.id = cp.room_id
    where cp.room_id = p_room_id
      and cp.user_id = v_user
      and cp.left_at is null
      and r.ended_at is null
  ) then
    return jsonb_build_object('ok', false, 'error', 'unauthorized_room');
  end if;

  select max_message_length
  into v_max_length
  from public.app_settings
  where id = true;

  v_max_length := coalesce(v_max_length, 1000);
  v_clean := regexp_replace(coalesce(p_message, ''), '[[:cntrl:]]', '', 'g');
  v_clean := btrim(v_clean);

  if v_clean = '' then
    return jsonb_build_object('ok', false, 'error', 'empty');
  end if;

  if char_length(v_clean) > v_max_length then
    return jsonb_build_object(
      'ok', false,
      'error', 'too_long',
      'maxLength', v_max_length
    );
  end if;

  if lower(v_clean) ~
    '([[:<:]](kill yourself|self harm|rape|terrorist)[[:>:]]|<script|javascript:)'
  then
    return jsonb_build_object('ok', false, 'error', 'blocked_content');
  end if;

  delete from public.chat_message_dedup
  where expires_at < now();

  if exists (
    select 1
    from public.chat_message_dedup
    where room_id = p_room_id
      and user_id = v_user
      and message_id = p_message_id
  ) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  if not public.consume_message_token(p_room_id) then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  insert into public.chat_message_dedup(room_id, user_id, message_id, expires_at)
  values (p_room_id, v_user, p_message_id, now() + interval '10 minutes');

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'cleanMessage', v_clean
  );
end;
$$;

create or replace function public.cleanup_stale_chat_state()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.chat_presence
  where last_seen_at < now() - interval '45 seconds';

  delete from public.chat_queue
  where joined_at < now() - interval '45 seconds';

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
        and p.last_seen_at >= now() - interval '20 seconds'
    );

  update public.chat_rooms r
  set ended_at = coalesce(r.ended_at, now())
  where r.ended_at is null
    and exists (
      select 1
      from public.chat_participants cp
      where cp.room_id = r.id
        and cp.left_at is not null
    );
end;
$$;

grant execute on function public.send_chat_message(uuid, uuid, text) to anon, authenticated;
grant execute on function public.cleanup_stale_chat_state() to anon, authenticated;

create or replace function public.consume_message_token(p_room_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_window public.chat_send_windows%rowtype;
  v_seconds integer;
  v_limit integer;
begin
  if not exists (
    select 1
    from public.chat_participants cp
    join public.chat_rooms r on r.id = cp.room_id
    where cp.room_id = p_room_id
      and cp.user_id = v_user
      and cp.left_at is null
      and r.ended_at is null
  ) then
    return false;
  end if;

  select
    greatest(coalesce(message_limit_window_seconds, 10), 1),
    greatest(coalesce(message_limit_count, 20), 1)
  into v_seconds, v_limit
  from public.app_settings
  where id = true;

  v_seconds := coalesce(v_seconds, 10);
  v_limit := coalesce(v_limit, 20);

  select * into v_window
  from public.chat_send_windows
  where user_id = v_user
  for update;

  if not found or v_window.window_started_at < now() - make_interval(secs => v_seconds) then
    insert into public.chat_send_windows(user_id, window_started_at, count)
    values (v_user, now(), 1)
    on conflict (user_id) do update set
      window_started_at = now(),
      count = 1;
    return true;
  end if;

  if v_window.count >= v_limit then
    return false;
  end if;

  update public.chat_send_windows
  set count = count + 1
  where user_id = v_user;
  return true;
end;
$$;

grant execute on function public.consume_message_token(uuid) to anon, authenticated;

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
  v_timeout integer;
begin
  if v_user is null then
    return jsonb_build_object('error', 'unauthenticated');
  end if;

  if exists (
    select 1
    from public.app_settings
    where id = true
      and maintenance_mode = true
  ) then
    return jsonb_build_object('error', 'maintenance');
  end if;

  perform public.cleanup_stale_chat_state();

  select matching_timeout_seconds
  into v_timeout
  from public.app_settings
  where id = true;
  v_timeout := greatest(coalesce(v_timeout, 60), 15);

  insert into public.chat_presence(user_id, connection_id, last_seen_at)
  values (v_user, left(coalesce(p_connection_id, ''), 64), now())
  on conflict (user_id) do update set
    connection_id = excluded.connection_id,
    last_seen_at = now();

  if exists (
    select 1
    from public.anonymous_profiles
    where id = v_user
      and banned_until is not null
      and banned_until > now()
  ) then
    return jsonb_build_object('error', 'banned');
  end if;

  perform pg_advisory_xact_lock(hashtext('hellostranger-matching'));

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

  delete from public.chat_queue
  where user_id = v_user
     or joined_at < now() - make_interval(secs => v_timeout);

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
      select 1
      from public.user_blocks b
      where (b.blocker_id = v_user and b.blocked_id = q.user_id)
         or (b.blocker_id = q.user_id and b.blocked_id = v_user)
    )
  order by
    case
      when cardinality(coalesce(p_interests, '{}')) > 0
      then (
        select count(*)
        from unnest(q.interests) q_interest
        where q_interest = any(coalesce(p_interests, '{}'))
      )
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
  from public.anonymous_profiles
  where id = v_candidate;

  return jsonb_build_object(
    'status', 'matched',
    'room_id', v_room,
    'stranger_id', v_public_id
  );
end;
$$;

grant execute on function public.join_chat_queue(text[], text) to anon, authenticated;
