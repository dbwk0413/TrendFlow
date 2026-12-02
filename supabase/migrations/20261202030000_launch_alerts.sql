-- =========================================================
-- 포트폴리오 랜딩: 실시간 분석 재개 알림 신청
--  - 로그인 없이 신청 (anon 역할)
--  - 개인정보: 이메일만 수집 / 목적: 재개 알림 1회 / 보유: 알림 발송 후 또는 철회 시 삭제
-- =========================================================

create table if not exists public.launch_alerts (
  email text primary key check (char_length(email) between 5 and 254),
  source text,
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.launch_alerts enable row level security;
-- 정책을 만들지 않으므로 anon/authenticated는 직접 읽기·쓰기 불가 (아래 함수로만 등록)

create or replace function public.subscribe_launch_alert(
  p_email text,
  p_consent boolean,
  p_source text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(left(coalesce(p_email, ''), 254)));
begin
  if coalesce(p_consent, false) is not true then
    raise exception 'consent required';
  end if;

  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid email';
  end if;

  insert into public.launch_alerts (email, source)
  values (v_email, nullif(left(coalesce(p_source, ''), 50), ''))
  on conflict (email) do update
    set consented_at = now(),
        source = coalesce(excluded.source, public.launch_alerts.source);
end;
$$;

revoke all on function public.subscribe_launch_alert(text, boolean, text) from public;
grant execute on function public.subscribe_launch_alert(text, boolean, text) to anon, authenticated;
