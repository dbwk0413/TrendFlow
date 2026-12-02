-- =========================================================
-- 롱테일 바구니 계정 저장 (로그인 회원만)
--  - 바구니는 누구나 브라우저에 담을 수 있고 로그인하면 계정에 저장됩니다
--  - 검색 추이 비교(네이버 API)는 로그인과 무관하게 열려 있습니다
--  - 회원당 최대 30개
-- =========================================================

create table if not exists public.saved_keywords (
  user_id uuid not null references auth.users (id) on delete cascade,
  keyword text not null check (char_length(keyword) between 1 and 30),
  created_at timestamptz not null default now(),
  primary key (user_id, keyword)
);

alter table public.saved_keywords enable row level security;

drop policy if exists "saved_keywords_select_own" on public.saved_keywords;
create policy "saved_keywords_select_own"
  on public.saved_keywords for select
  to authenticated
  using (user_id = auth.uid());

create or replace function public.add_saved_keywords(p_keywords text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_keyword text;
  v_count integer;
begin
  if v_uid is null or v_is_anon then
    raise exception 'login required';
  end if;

  foreach v_keyword in array coalesce(p_keywords, '{}') loop
    v_keyword := left(regexp_replace(trim(coalesce(v_keyword, '')), '\s+', ' ', 'g'), 30);
    continue when v_keyword = '';

    select count(*) into v_count from public.saved_keywords where user_id = v_uid;
    exit when v_count >= 30;

    insert into public.saved_keywords (user_id, keyword)
    values (v_uid, v_keyword)
    on conflict do nothing;
  end loop;

  select count(*) into v_count from public.saved_keywords where user_id = v_uid;
  return v_count;
end;
$$;

create or replace function public.remove_saved_keyword(p_keyword text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'login required';
  end if;

  delete from public.saved_keywords
   where user_id = auth.uid() and keyword = p_keyword;
end;
$$;

revoke all on function public.add_saved_keywords(text[]) from public, anon;
revoke all on function public.remove_saved_keyword(text) from public, anon;
grant execute on function public.add_saved_keywords(text[]) to authenticated;
grant execute on function public.remove_saved_keyword(text) to authenticated;
grant select on public.saved_keywords to authenticated;
