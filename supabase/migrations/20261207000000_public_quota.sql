-- =========================================================
-- 로그인 없이 쓰는 공개 기능의 하루 한도 (범위별)
--  - 첫 버전 분석(analyze-classic) 등 공개 함수가 함께 씁니다
--  - trend_compare_usage 표를 같이 쓰고 버킷 이름 앞에 범위를 붙입니다
--      '<scope>:ip:<해시>'  접속자별 하루 횟수
--      '<scope>:global'     범위 전체 하루 상한
--  - 이틀 지난 기록은 호출 때마다 지웁니다
--  - service_role(서버 함수)만 호출 가능
-- =========================================================

create or replace function public.consume_public_quota(
  p_scope text,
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
  v_scope text := left(regexp_replace(coalesce(p_scope, 'public'), '[^a-z0-9_-]', '', 'g'), 24);
  v_ip_bucket text;
  v_global_bucket text;
  v_ip integer;
  v_global integer;
begin
  if v_scope = '' then
    v_scope := 'public';
  end if;

  v_ip_bucket := v_scope || ':ip:' || left(coalesce(p_ip_hash, 'unknown'), 64);
  v_global_bucket := v_scope || ':global';

  delete from public.trend_compare_usage
   where usage_date < v_date - 1;

  insert into public.trend_compare_usage (bucket, usage_date, count)
  values (v_ip_bucket, v_date, 0), (v_global_bucket, v_date, 0)
  on conflict do nothing;

  update public.trend_compare_usage
     set count = count + 1
   where bucket = v_ip_bucket and usage_date = v_date and count < p_ip_limit
  returning count into v_ip;

  if v_ip is null then
    select t.count into v_global from public.trend_compare_usage t
     where t.bucket = v_global_bucket and t.usage_date = v_date;
    return query select false, p_ip_limit, coalesce(v_global, 0), 'ip_limit';
    return;
  end if;

  update public.trend_compare_usage
     set count = count + 1
   where bucket = v_global_bucket and usage_date = v_date and count < p_global_limit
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

create or replace function public.refund_public_quota(p_scope text, p_ip_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scope text := left(regexp_replace(coalesce(p_scope, 'public'), '[^a-z0-9_-]', '', 'g'), 24);
begin
  if v_scope = '' then
    v_scope := 'public';
  end if;

  update public.trend_compare_usage
     set count = greatest(count - 1, 0)
   where usage_date = public.kst_today()
     and bucket in (
       v_scope || ':ip:' || left(coalesce(p_ip_hash, 'unknown'), 64),
       v_scope || ':global'
     );
end;
$$;

revoke all on function public.consume_public_quota(text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.refund_public_quota(text, text) from public, anon, authenticated;
grant execute on function public.consume_public_quota(text, text, integer, integer) to service_role;
grant execute on function public.refund_public_quota(text, text) to service_role;
