create or replace function public.require_admin()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.jwt()->'app_metadata'->>'is_admin', 'false') <> 'true' then
    raise exception 'Unauthorized';
  end if;
end;
$$;

create or replace function public.get_app_settings()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_admin();
  return (
    select jsonb_build_object(
      'maxMessageLength', max_message_length,
      'messageLimitWindowSeconds', message_limit_window_seconds,
      'messageLimitCount', message_limit_count,
      'matchingTimeoutSeconds', matching_timeout_seconds,
      'maintenanceMode', maintenance_mode
    )
    from public.app_settings
    where id = true
  );
end;
$$;

create or replace function public.update_app_settings(
  p_max_message_length integer,
  p_message_limit_window_seconds integer,
  p_message_limit_count integer,
  p_matching_timeout_seconds integer,
  p_maintenance_mode boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_admin();
  update public.app_settings
  set
    max_message_length = greatest(p_max_message_length, 100),
    message_limit_window_seconds = greatest(p_message_limit_window_seconds, 1),
    message_limit_count = greatest(p_message_limit_count, 1),
    matching_timeout_seconds = greatest(p_matching_timeout_seconds, 15),
    maintenance_mode = p_maintenance_mode,
    updated_at = now()
  where id = true;
end;
$$;

create or replace function public.set_chat_ban(
  p_public_id text,
  p_ban_until timestamptz
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
begin
  perform public.require_admin();

  select id into v_user
  from public.anonymous_profiles
  where public_id = p_public_id;

  if v_user is null then
    raise exception 'User not found';
  end if;

  update public.anonymous_profiles
  set banned_until = p_ban_until
  where id = v_user;

  delete from public.chat_queue where user_id = v_user;
  delete from public.chat_presence where user_id = v_user;
end;
$$;

create or replace function public.review_chat_report(p_report_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_admin();
  update public.user_reports
  set status = 'reviewed'
  where id = p_report_id;
end;
$$;

grant execute on function public.require_admin() to authenticated;
grant execute on function public.get_app_settings() to authenticated;
grant execute on function public.update_app_settings(integer, integer, integer, integer, boolean) to authenticated;
grant execute on function public.set_chat_ban(text, timestamptz) to authenticated;
grant execute on function public.review_chat_report(uuid) to authenticated;
