-- =========================================================
-- TrendFlow: 계정 · 일일 사용량 · 출시 알림(waitlist)
--
-- 적용 방법 (둘 중 하나)
--   1) Supabase 대시보드 > SQL Editor에 이 파일 전체를 붙여넣고 Run
--   2) Supabase CLI: supabase db push
--
-- 사용량 한도의 기준값은 이 파일의 usage_limit() 함수입니다.
-- 프론트의 src/usageConfig.ts 값은 화면 표시용이므로 함께 맞춰 주세요.
-- =========================================================


-- ---------------------------------------------------------
-- 1. 테이블
-- ---------------------------------------------------------

-- 사용자별 요금제. 익명 사용자도 행을 가집니다(트리거로 자동 생성).
-- 익명 → 소셜 로그인 연결(linkIdentity) 시 user id가 그대로 유지되므로
-- 같은 행을 계속 사용합니다.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'pro')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 하루 단위 분석 횟수 (KST 기준 날짜)
create table if not exists public.usage_daily (
  user_id uuid not null references auth.users (id) on delete cascade,
  usage_date date not null,
  count integer not null default 0 check (count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, usage_date)
);

-- PRO 출시 알림 신청
create table if not exists public.waitlist (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  created_at timestamptz not null default now()
);


-- ---------------------------------------------------------
-- 2. RLS: 사용자는 자기 행만 읽을 수 있고, 쓰기는 함수로만
-- ---------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.usage_daily enable row level security;
alter table public.waitlist enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "usage_select_own" on public.usage_daily;
create policy "usage_select_own" on public.usage_daily
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "waitlist_select_own" on public.waitlist;
create policy "waitlist_select_own" on public.waitlist
  for select to authenticated
  using ((select auth.uid()) = user_id);


-- ---------------------------------------------------------
-- 3. 공통 함수
-- ---------------------------------------------------------

-- 한국 시간 기준 오늘 날짜 (매일 00:00 KST 초기화)
create or replace function public.kst_today()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'Asia/Seoul')::date;
$$;

-- 하루 한도: 비회원 3회 / 무료 회원 5회 / PRO 100회(공정사용 상한)
create or replace function public.usage_limit(p_plan text, p_is_anonymous boolean)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_is_anonymous then 3
    when p_plan = 'pro' then 100
    else 5
  end;
$$;


-- ---------------------------------------------------------
-- 4. 신규 사용자 → profiles 자동 생성
-- ---------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id)
  values (new.id)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 이미 가입된 사용자에게도 profiles 행 생성
insert into public.profiles (id)
select id from auth.users
on conflict (id) do nothing;


-- ---------------------------------------------------------
-- 5. 사용량 차감 / 환불 (Edge Function의 service role만 호출)
-- ---------------------------------------------------------

-- 한도 안이면 1회 차감하고 allowed = true.
-- 한도 초과면 차감하지 않고 allowed = false.
-- UPDATE ... WHERE count < limit 한 문장으로 처리하므로 동시 요청에도 안전합니다.
create or replace function public.consume_usage(p_user_id uuid, p_is_anonymous boolean)
returns table (
  allowed boolean,
  used integer,
  usage_limit integer,
  remaining integer,
  plan text,
  usage_date date
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan text;
  v_limit integer;
  v_date date := public.kst_today();
  v_used integer;
begin
  select p.plan into v_plan from public.profiles p where p.id = p_user_id;
  v_plan := coalesce(v_plan, 'free');
  v_limit := public.usage_limit(v_plan, p_is_anonymous);

  insert into public.usage_daily (user_id, usage_date, count)
  values (p_user_id, v_date, 0)
  on conflict on constraint usage_daily_pkey do nothing;

  update public.usage_daily u
     set count = u.count + 1,
         updated_at = now()
   where u.user_id = p_user_id
     and u.usage_date = v_date
     and u.count < v_limit
  returning u.count into v_used;

  if found then
    return query select true, v_used, v_limit, greatest(v_limit - v_used, 0),
      case when p_is_anonymous then 'anonymous' else v_plan end, v_date;
  else
    select u.count into v_used
      from public.usage_daily u
     where u.user_id = p_user_id and u.usage_date = v_date;
    return query select false, coalesce(v_used, 0), v_limit, 0,
      case when p_is_anonymous then 'anonymous' else v_plan end, v_date;
  end if;
end;
$$;

-- 분석이 실패했을 때 예약한 1회를 되돌림
create or replace function public.refund_usage(p_user_id uuid, p_usage_date date)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.usage_daily
     set count = greatest(count - 1, 0),
         updated_at = now()
   where user_id = p_user_id
     and usage_date = p_usage_date;
$$;

-- 결제 연동 후 요금제 변경용 (service role 전용)
-- TODO(payment): 토스페이먼츠 빌링 승인 웹훅에서 이 함수를 호출
create or replace function public.set_user_plan(p_user_id uuid, p_plan text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles
     set plan = p_plan,
         updated_at = now()
   where id = p_user_id;
$$;


-- ---------------------------------------------------------
-- 6. 로그인 사용자가 직접 호출하는 함수
-- ---------------------------------------------------------

-- 헤더 배지용: 오늘 사용량 조회
create or replace function public.get_usage_status()
returns table (
  used integer,
  usage_limit integer,
  remaining integer,
  plan text,
  is_anonymous boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_plan text;
  v_limit integer;
  v_used integer;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;

  select p.plan into v_plan from public.profiles p where p.id = v_uid;
  v_plan := coalesce(v_plan, 'free');
  v_limit := public.usage_limit(v_plan, v_is_anon);

  select u.count into v_used
    from public.usage_daily u
   where u.user_id = v_uid and u.usage_date = public.kst_today();
  v_used := coalesce(v_used, 0);

  return query select v_used, v_limit, greatest(v_limit - v_used, 0),
    case when v_is_anon then 'anonymous' else v_plan end, v_is_anon;
end;
$$;

-- PRO 출시 알림 신청 (정식 회원만)
create or replace function public.join_waitlist()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
begin
  if v_uid is null or v_is_anon then
    raise exception 'login required';
  end if;

  insert into public.waitlist (user_id, email)
  select v_uid, u.email from auth.users u where u.id = v_uid
  on conflict on constraint waitlist_pkey do nothing;
end;
$$;


-- ---------------------------------------------------------
-- 7. 실행 권한
-- ---------------------------------------------------------

revoke all on function public.consume_usage(uuid, boolean) from public, anon, authenticated;
revoke all on function public.refund_usage(uuid, date) from public, anon, authenticated;
revoke all on function public.set_user_plan(uuid, text) from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.consume_usage(uuid, boolean) to service_role;
grant execute on function public.refund_usage(uuid, date) to service_role;
grant execute on function public.set_user_plan(uuid, text) to service_role;

revoke all on function public.get_usage_status() from public, anon;
revoke all on function public.join_waitlist() from public, anon;
grant execute on function public.get_usage_status() to authenticated;
grant execute on function public.join_waitlist() to authenticated;
