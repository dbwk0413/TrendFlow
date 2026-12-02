-- =========================================================
-- TrendFlow 2차: 얼리버드 사전 신청 설문 · 관심 주제(주간 리포트) 등록
--
-- 20261202000000_auth_usage.sql 다음에 적용하세요.
-- =========================================================


-- ---------------------------------------------------------
-- 1. 사전 신청(waitlist)에 설문 응답 추가
-- ---------------------------------------------------------

alter table public.waitlist
  add column if not exists role text,
  add column if not exists wanted_feature text,
  add column if not exists contact_email text,
  add column if not exists updated_at timestamptz not null default now();

drop function if exists public.join_waitlist();

-- 사전 신청 + 설문(모두 선택 항목). 다시 제출하면 응답을 갱신합니다.
create or replace function public.join_waitlist(
  p_role text default null,
  p_feature text default null,
  p_contact_email text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_email text := nullif(trim(left(coalesce(p_contact_email, ''), 254)), '');
begin
  if v_uid is null or v_is_anon then
    raise exception 'login required';
  end if;

  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid email';
  end if;

  insert into public.waitlist (user_id, email, role, wanted_feature, contact_email)
  select v_uid, u.email,
         nullif(left(coalesce(p_role, ''), 50), ''),
         nullif(left(coalesce(p_feature, ''), 50), ''),
         v_email
    from auth.users u
   where u.id = v_uid
  on conflict on constraint waitlist_pkey do update
     set role = coalesce(excluded.role, public.waitlist.role),
         wanted_feature = coalesce(excluded.wanted_feature, public.waitlist.wanted_feature),
         contact_email = coalesce(excluded.contact_email, public.waitlist.contact_email),
         updated_at = now();
end;
$$;

revoke all on function public.join_waitlist(text, text, text) from public, anon;
grant execute on function public.join_waitlist(text, text, text) to authenticated;


-- ---------------------------------------------------------
-- 2. 관심 주제 등록 (주간 트렌드 리포트 사전 등록)
--    발송 기능은 다음 단계. 지금은 등록 수요를 모읍니다.
-- ---------------------------------------------------------

create table if not exists public.watch_topics (
  user_id uuid not null references auth.users (id) on delete cascade,
  topic text not null check (char_length(topic) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (user_id, topic)
);

alter table public.watch_topics enable row level security;

drop policy if exists "watch_topics_select_own" on public.watch_topics;
create policy "watch_topics_select_own" on public.watch_topics
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- 등록 후 내 관심 주제 개수를 돌려줌 (1인 최대 10개)
create or replace function public.register_watch_topic(p_topic text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_topic text := trim(left(coalesce(p_topic, ''), 100));
  v_count integer;
begin
  if v_uid is null or v_is_anon then
    raise exception 'login required';
  end if;

  if v_topic = '' then
    raise exception 'empty topic';
  end if;

  select count(*) into v_count from public.watch_topics w where w.user_id = v_uid;

  if v_count >= 10 and not exists (
    select 1 from public.watch_topics w where w.user_id = v_uid and w.topic = v_topic
  ) then
    raise exception 'topic limit reached';
  end if;

  insert into public.watch_topics (user_id, topic)
  values (v_uid, v_topic)
  on conflict on constraint watch_topics_pkey do nothing;

  select count(*) into v_count from public.watch_topics w where w.user_id = v_uid;
  return v_count;
end;
$$;

revoke all on function public.register_watch_topic(text) from public, anon;
grant execute on function public.register_watch_topic(text) to authenticated;
