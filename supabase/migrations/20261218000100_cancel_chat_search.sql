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
