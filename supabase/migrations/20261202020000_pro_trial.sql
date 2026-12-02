-- =========================================================
-- TrendFlow 3차: 회원 PRO 체험
--
-- - 회원(카카오·구글 로그인)은 계정당 1회, 24시간 동안 PRO 기능을 체험할 수 있습니다.
-- - 체험 중 plan 값은 'trial'로 계산되고, PRO 기능은 모두 열리지만
--   하루 분석 한도는 20회입니다(CLOVA 비용 보호).
-- - 나중에 보상형 광고(AdSense Offerwall 등)를 붙일 때는
--   start_pro_trial의 p_source로 'rewarded_ad'를 받아 같은 구조를 재사용합니다.
--
-- 20261202010000_growth.sql 다음에 적용하세요.
-- =========================================================


-- ---------------------------------------------------------
-- 1. 체험 기록 컬럼
-- ---------------------------------------------------------

alter table public.profiles
  add column if not exists pro_trial_until timestamptz,
  add column if not exists trial_used_at timestamptz,
  add column if not exists trial_source text;


-- ---------------------------------------------------------
-- 2. 실제 적용 요금제 계산 (anonymous / free / trial / pro)
-- ---------------------------------------------------------

create or replace function public.effective_plan(p_user_id uuid, p_is_anonymous boolean)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_is_anonymous then 'anonymous'
    when p.plan = 'pro' then 'pro'
    when p.pro_trial_until is not null and p.pro_trial_until > now() then 'trial'
    else 'free'
  end
  from (select 1) as one
  left join public.profiles p on p.id = p_user_id;
$$;

revoke all on function public.effective_plan(uuid, boolean) from public, anon, authenticated;
grant execute on function public.effective_plan(uuid, boolean) to service_role;


-- 하루 한도: 비회원 3 / 무료 5 / 체험 20 / PRO 100
create or replace function public.usage_limit(p_plan text, p_is_anonymous boolean)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_is_anonymous then 3
    when p_plan = 'pro' then 100
    when p_plan = 'trial' then 20
    else 5
  end;
$$;


-- ---------------------------------------------------------
-- 3. 사용량 차감: 체험 상태 반영
-- ---------------------------------------------------------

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
  v_plan text := public.effective_plan(p_user_id, p_is_anonymous);
  v_limit integer := public.usage_limit(v_plan, p_is_anonymous);
  v_date date := public.kst_today();
  v_used integer;
begin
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
    return query select true, v_used, v_limit, greatest(v_limit - v_used, 0), v_plan, v_date;
  else
    select u.count into v_used
      from public.usage_daily u
     where u.user_id = p_user_id and u.usage_date = v_date;
    return query select false, coalesce(v_used, 0), v_limit, 0, v_plan, v_date;
  end if;
end;
$$;

revoke all on function public.consume_usage(uuid, boolean) from public, anon, authenticated;
grant execute on function public.consume_usage(uuid, boolean) to service_role;


-- ---------------------------------------------------------
-- 4. 배지용 상태 조회: 체험 정보 추가 (반환 형식이 바뀌어 다시 생성)
-- ---------------------------------------------------------

drop function if exists public.get_usage_status();

create function public.get_usage_status()
returns table (
  used integer,
  usage_limit integer,
  remaining integer,
  plan text,
  is_anonymous boolean,
  trial_until timestamptz,
  trial_available boolean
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
  v_trial_until timestamptz;
  v_trial_used timestamptz;
  v_base_plan text;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;

  v_plan := public.effective_plan(v_uid, v_is_anon);
  v_limit := public.usage_limit(v_plan, v_is_anon);

  select p.pro_trial_until, p.trial_used_at, p.plan
    into v_trial_until, v_trial_used, v_base_plan
    from public.profiles p
   where p.id = v_uid;

  select u.count into v_used
    from public.usage_daily u
   where u.user_id = v_uid and u.usage_date = public.kst_today();
  v_used := coalesce(v_used, 0);

  return query select
    v_used,
    v_limit,
    greatest(v_limit - v_used, 0),
    v_plan,
    v_is_anon,
    case when v_plan = 'trial' then v_trial_until else null end,
    (not v_is_anon and v_trial_used is null and coalesce(v_base_plan, 'free') <> 'pro');
end;
$$;

revoke all on function public.get_usage_status() from public, anon;
grant execute on function public.get_usage_status() to authenticated;


-- ---------------------------------------------------------
-- 5. 체험 시작 (회원 1회, 24시간)
-- ---------------------------------------------------------

create or replace function public.start_pro_trial(p_source text default 'signup')
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_anon boolean := coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
  v_until timestamptz := now() + interval '24 hours';
  v_updated integer;
begin
  if v_uid is null or v_is_anon then
    raise exception 'login required';
  end if;

  -- 보상형 광고는 서버 검증이 붙기 전까지 허용하지 않음
  if coalesce(p_source, 'signup') <> 'signup' then
    raise exception 'unsupported trial source';
  end if;

  insert into public.profiles (id) values (v_uid)
  on conflict on constraint profiles_pkey do nothing;

  update public.profiles p
     set pro_trial_until = v_until,
         trial_used_at = now(),
         trial_source = 'signup',
         updated_at = now()
   where p.id = v_uid
     and p.trial_used_at is null
     and p.plan <> 'pro';

  get diagnostics v_updated = row_count;

  if v_updated = 0 then
    raise exception 'trial already used';
  end if;

  return v_until;
end;
$$;

revoke all on function public.start_pro_trial(text) from public, anon;
grant execute on function public.start_pro_trial(text) to authenticated;
