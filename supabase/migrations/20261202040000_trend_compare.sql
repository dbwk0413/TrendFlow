-- =========================================================
-- 직접 만들어 보기: 데이터랩 검색 추이 비교 사용량
--  - 로그인 없이 쓰므로 접속 IP를 복원할 수 없는 해시로 바꿔 하루 횟수만 셉니다
--  - 'global' 버킷은 네이버 API 호출량 전체 상한
--  - 이틀이 지난 기록은 호출 때마다 지웁니다
--  - service_role(서버 함수)만 호출 가능
-- =========================================================

create table if not exists public.trend_compare_usage (
  bucket text not null,
  usage_date date not null,
  count integer not null default 0 check (count >= 0),
  primary key (bucket, usage_date)
);

alter table public.trend_compare_usage enable row level security;
-- 정책 없음: anon/authenticated는 읽기·쓰기 불가

create or replace function public.consume_trend_compare(
  p_ip_hash text,
  p_ip_limit integer,
  p_global_limit integer
)
returns table (allowed boolean, ip_used integer, global_used integer, reason text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_date date := public.kst_today();
  v_ip_bucket text := 'ip:' || left(coalesce(p_ip_hash, 'unknown'), 64);
  v_ip integer;
  v_global integer;
begin
  delete from public.trend_compare_usage
   where usage_date < v_date - 1;

  insert into public.trend_compare_usage (bucket, usage_date, count)
  values (v_ip_bucket, v_date, 0), ('global', v_date, 0)
  on conflict do nothing;

  update public.trend_compare_usage
     set count = count + 1
   where bucket = v_ip_bucket and usage_date = v_date and count < p_ip_limit
  returning count into v_ip;

  if v_ip is null then
    select t.count into v_global from public.trend_compare_usage t
     where t.bucket = 'global' and t.usage_date = v_date;
    return query select false, p_ip_limit, coalesce(v_global, 0), 'ip_limit';
    return;
  end if;

  update public.trend_compare_usage
     set count = count + 1
   where bucket = 'global' and usage_date = v_date and count < p_global_limit
  returning count into v_global;

  if v_global is null then
    update public.trend_compare_usage
       set count = greatest(count - 1, 0)
     where bucket = v_ip_bucket and usage_date = v_date;
    return query select false, v_ip - 1, p_global_limit, 'global_limit';
    return;
  end if;

  return query select true, v_ip, v_global, 'ok';
end;
$$;

-- 네이버 호출이 실패하면 횟수를 돌려줍니다
create or replace function public.refund_trend_compare(p_ip_hash text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.trend_compare_usage
     set count = greatest(count - 1, 0)
   where usage_date = public.kst_today()
     and bucket in ('ip:' || left(coalesce(p_ip_hash, 'unknown'), 64), 'global');
$$;

revoke all on function public.consume_trend_compare(text, integer, integer) from public, anon, authenticated;
revoke all on function public.refund_trend_compare(text) from public, anon, authenticated;
grant execute on function public.consume_trend_compare(text, integer, integer) to service_role;
grant execute on function public.refund_trend_compare(text) to service_role;
