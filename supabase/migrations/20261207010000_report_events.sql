-- =========================================================
-- 7. 자체 수집 기록 (관리자 리포트 대시보드용)
--
-- - 첫 버전 검색(analyze-classic)과 키워드 조합 비교(compare-trends)가
--   서버에서 한 줄씩 남깁니다
-- - IP와 계정 정보는 남기지 않습니다
-- - 검색어는 저장 전에 이메일과 전화번호 모양을 지우고 30자로 자릅니다
-- - 표에 직접 접근할 수 있는 역할은 service_role 뿐입니다
-- =========================================================

create table if not exists public.tf_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null check (char_length(kind) between 1 and 24),
  outcome text not null default 'ok' check (char_length(outcome) between 1 and 24),
  query text check (query is null or char_length(query) <= 30)
);

create index if not exists tf_events_created_at_idx on public.tf_events (created_at);
create index if not exists tf_events_kind_created_idx on public.tf_events (kind, created_at);

alter table public.tf_events enable row level security;
revoke all on public.tf_events from public, anon, authenticated;

-- 검색어 정리: 개인정보로 보이는 부분 제거 + 공백 정리 + 30자 제한
create or replace function public.tf_clean_query(p_query text)
returns text
language sql
immutable
set search_path = public
as $$
  select nullif(
    left(
      btrim(
        regexp_replace(
          regexp_replace(
            regexp_replace(coalesce(p_query, ''), '[^[:space:]@]+@[^[:space:]@]+', ' ', 'g'),
            '[0-9][0-9 .-]{7,}[0-9]', ' ', 'g'
          ),
          '[[:space:]]+', ' ', 'g'
        )
      ),
      30
    ),
    ''
  );
$$;

-- 기록 남기기: 검색어 여러 개면 한 줄씩
create or replace function public.log_tf_events(
  p_kind text,
  p_outcome text,
  p_queries text[] default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text := left(regexp_replace(lower(coalesce(p_kind, '')), '[^a-z0-9_]', '', 'g'), 24);
  v_outcome text := left(regexp_replace(lower(coalesce(p_outcome, 'ok')), '[^a-z0-9_]', '', 'g'), 24);
begin
  if v_kind = '' then
    return;
  end if;

  if v_outcome = '' then
    v_outcome := 'ok';
  end if;

  if p_queries is null or cardinality(p_queries) = 0 then
    insert into public.tf_events (kind, outcome, query) values (v_kind, v_outcome, null);
    return;
  end if;

  insert into public.tf_events (kind, outcome, query)
  select v_kind, v_outcome, public.tf_clean_query(q)
  from unnest(p_queries[1:5]) as q;
end;
$$;

-- 기간 단위별 집계 (한국 시간 기준)
create or replace function public.admin_event_series(
  p_grain text,
  p_from date,
  p_to date
)
returns table (period text, kind text, outcome text, n bigint)
language sql
stable
security definer
set search_path = public
as $$
  with e as (
    select (created_at at time zone 'Asia/Seoul')::date as d, kind, outcome
    from public.tf_events
    where created_at >= (p_from::timestamp at time zone 'Asia/Seoul')
      and created_at < ((p_to + 1)::timestamp at time zone 'Asia/Seoul')
  )
  select
    case p_grain
      when 'week' then to_char(d, 'IYYY"-W"IW')
      when 'month' then to_char(d, 'YYYY-MM')
      when 'year' then to_char(d, 'YYYY')
      else to_char(d, 'YYYY-MM-DD')
    end as period,
    kind,
    outcome,
    count(*)::bigint as n
  from e
  group by 1, 2, 3
  order by 1, 2, 3;
$$;

-- 많이 입력한 검색어
create or replace function public.admin_top_queries(
  p_kind text,
  p_from date,
  p_to date,
  p_limit int default 20
)
returns table (query text, n bigint, ok_n bigint)
language sql
stable
security definer
set search_path = public
as $$
  select
    lower(query) as query,
    count(*)::bigint as n,
    count(*) filter (where outcome = 'ok')::bigint as ok_n
  from public.tf_events
  where kind = p_kind
    and query is not null
    and created_at >= (p_from::timestamp at time zone 'Asia/Seoul')
    and created_at < ((p_to + 1)::timestamp at time zone 'Asia/Seoul')
  group by 1
  order by n desc, query
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;

revoke all on function public.tf_clean_query(text) from public, anon, authenticated;
revoke all on function public.log_tf_events(text, text, text[]) from public, anon, authenticated;
revoke all on function public.admin_event_series(text, date, date) from public, anon, authenticated;
revoke all on function public.admin_top_queries(text, date, date, int) from public, anon, authenticated;

grant execute on function public.tf_clean_query(text) to service_role;
grant execute on function public.log_tf_events(text, text, text[]) to service_role;
grant execute on function public.admin_event_series(text, date, date) to service_role;
grant execute on function public.admin_top_queries(text, date, date, int) to service_role;
grant select, insert on public.tf_events to service_role;
