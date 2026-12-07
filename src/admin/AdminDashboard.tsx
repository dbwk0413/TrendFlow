/*
 * 배포자 전용 리포트 대시보드 (주소 끝 #admin)
 *
 * - 데이터는 admin-report 함수가 GA4 Data API와 자체 수집 기록(tf_events)에서 모아 줍니다
 * - 관리자 키(ADMIN_DASHBOARD_KEY)는 이 브라우저 localStorage에만 저장합니다
 * - 이 화면에서는 GA4와 Meta 측정을 켜지 않습니다
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isExcludedBrowser, setExcludedBrowser } from "../analytics";
import { supabaseAnonKey, supabaseUrl } from "../supabaseClient";
import "./admin.css";

type Grain = "day" | "week" | "month" | "year";

type Metrics = {
  activeUsers: number;
  newUsers: number;
  sessions: number;
  engagedSessions: number;
  screenPageViews: number;
  userEngagementDuration: number;
  eventCount: number;
  keyEvents: number;
};

type Ga4Result =
  | {
      ok: true;
      series: Record<string, Metrics>;
      totals: Metrics;
      sources: { sessionSourceMedium: string; sessions: number; activeUsers: number; engagedSessions: number }[];
      events: { eventName: string; eventCount: number; totalUsers: number }[];
      devices: { deviceCategory: string; sessions: number; activeUsers: number }[];
    }
  | { ok: false; reason: string; message: string };

type TopQuery = { query: string; n: number; ok: number };

type FirstResult =
  | {
      ok: true;
      series: { period: string; kind: string; outcome: string; n: number }[];
      top: { classic: TopQuery[]; compare: TopQuery[] };
    }
  | { ok: false; reason: string; message: string };

type Report = {
  ok: true;
  grain: Grain;
  from: string;
  to: string;
  periods: string[];
  ga4: Ga4Result;
  first: FirstResult;
};

type FirstRow = {
  classic: number;
  classicOk: number;
  classicEmpty: number;
  classicFail: number;
  classicLimit: number;
  compare: number;
  compareLimit: number;
};

const KEY_STORAGE = "trendflow:admin-key";

const GRAIN_LABEL: Record<Grain, string> = {
  day: "일",
  week: "주",
  month: "월",
  year: "년",
};

const GRAIN_RANGE: Record<Grain, string> = {
  day: "최근 30일",
  week: "최근 12주",
  month: "최근 12개월",
  year: "최근 5년",
};

const EVENT_LABEL: Record<string, string> = {
  page_view: "페이지 조회",
  session_start: "세션 시작",
  first_visit: "첫 방문",
  user_engagement: "화면에 머무름",
  scroll: "끝까지 스크롤",
  click: "바깥 링크 클릭",
  file_download: "파일 다운로드",
  form_start: "입력 시작",
  form_submit: "양식 제출",
  view_search_results: "사이트 검색",
  classic_search_started: "첫 버전 검색 시작",
  classic_analysis_completed: "첫 버전 분석 완료",
  classic_analysis_failed: "첫 버전 분석 실패",
  classic_interest_clicked: "첫 버전 근거 기사 클릭",
  classic_article_clicked: "첫 버전 기사 링크 클릭",
  lab_opened: "LAB 열기",
  source_downloaded: "소스 다운로드",
  tab_viewed: "LAB 탭 보기",
  landing_cta_clicked: "랜딩 버튼 클릭",
  combo_word_added: "수식어 추가",
  trend_compared: "검색 추이 비교",
  combo_basket_copied: "바구니 복사",
  combo_basket_removed: "바구니 삭제",
  sample_interacted: "AI 예시 조작",
  search_executed: "확장판 분석 실행",
  limit_reached: "확장판 횟수 소진",
  paywall_clicked: "확장판 잠금 클릭",
  login_started: "로그인 시작",
  drill_down: "더 파고들기",
  basket_added: "바구니 담기",
};

const SERIES_COLORS = ["#257de0", "#f47230"];

/* ---------- 숫자 표시 ---------- */

const nf = new Intl.NumberFormat("ko-KR");

function num(value: number | null | undefined) {
  return value === null || value === undefined || Number.isNaN(value) ? "없음" : nf.format(Math.round(value));
}

function pct(part: number, whole: number) {
  if (!whole) return "없음";
  return `${((part / whole) * 100).toFixed(1)}%`;
}

function duration(seconds: number) {
  if (!seconds || !Number.isFinite(seconds)) return "0초";
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  return m ? `${m}분 ${s % 60}초` : `${s}초`;
}

function periodLabel(grain: Grain, key: string) {
  if (grain === "day") return `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
  if (grain === "week") return `${key.slice(2, 4)}년 ${Number(key.slice(6))}주`;
  if (grain === "month") return `${key.slice(2, 4)}년 ${Number(key.slice(5, 7))}월`;
  return `${key}년`;
}

function emptyFirst(): FirstRow {
  return { classic: 0, classicOk: 0, classicEmpty: 0, classicFail: 0, classicLimit: 0, compare: 0, compareLimit: 0 };
}

function bounce(m?: Metrics) {
  if (!m || !m.sessions) return null;
  return 1 - m.engagedSessions / m.sessions;
}

/* ---------- 선차트 ---------- */

type ChartSeries = { name: string; values: number[] };

function LineChart({
  title,
  labels,
  series,
  unit,
}: {
  title: string;
  labels: string[];
  series: ChartSeries[];
  unit: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const height = 220;
  const pad = { top: 14, right: 14, bottom: 30, left: 40 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const niceMax = (() => {
    const step = Math.pow(10, Math.floor(Math.log10(max)));
    return Math.ceil(max / step) * step;
  })();
  const n = labels.length;
  const x = (i: number) => pad.left + (n <= 1 ? innerW / 2 : (innerW * i) / (n - 1));
  const y = (v: number) => pad.top + innerH - (innerH * v) / niceMax;
  const ticks = [0, niceMax / 2, niceMax];
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(innerW / 64))));

  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const rel = ((event.clientX - rect.left) / rect.width) * innerW;
    const i = n <= 1 ? 0 : Math.round((rel / innerW) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };

  const empty = series.every((s) => s.values.every((v) => v === 0));

  return (
    <figure className="ad-chart">
      <figcaption>
        <strong>{title}</strong>
        <span className="ad-legend">
          {series.map((s, i) => (
            <span key={s.name}>
              <i style={{ background: SERIES_COLORS[i] }} aria-hidden="true" />
              {s.name}
            </span>
          ))}
        </span>
      </figcaption>
      <div className="ad-chart-box" ref={wrapRef}>
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${title} 선차트`}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} className="ad-grid" />
              <text x={pad.left - 8} y={y(t) + 4} textAnchor="end" className="ad-axis">
                {nf.format(t)}
              </text>
            </g>
          ))}
          {labels.map((label, i) =>
            i % labelEvery === 0 || i === n - 1 ? (
              <text
                key={label + i}
                x={x(i)}
                y={height - 8}
                textAnchor={n > 1 && i === 0 ? "start" : n > 1 && i === n - 1 ? "end" : "middle"}
                className="ad-axis"
              >
                {label}
              </text>
            ) : null
          )}
          {hover !== null && (
            <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} className="ad-cross" />
          )}
          {series.map((s, si) => (
            <g key={s.name}>
              <polyline
                fill="none"
                stroke={SERIES_COLORS[si]}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
              />
              {(n <= 31 || hover !== null) &&
                s.values.map((v, i) =>
                  n <= 31 || i === hover ? (
                    <circle
                      key={i}
                      cx={x(i)}
                      cy={y(v)}
                      r={i === hover ? 4.5 : 3}
                      fill={SERIES_COLORS[si]}
                      stroke="#fff"
                      strokeWidth={2}
                    />
                  ) : null
                )}
            </g>
          ))}
          <rect
            x={pad.left}
            y={pad.top}
            width={innerW}
            height={innerH}
            fill="transparent"
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
        {empty && <p className="ad-chart-empty">이 기간에는 아직 기록이 없어요</p>}
        {hover !== null && (
          <div
            className="ad-tip"
            style={{
              left: Math.min(Math.max(x(hover), 90), width - 90),
            }}
          >
            <strong>{labels[hover]}</strong>
            {series.map((s, si) => (
              <span key={s.name}>
                <i style={{ background: SERIES_COLORS[si] }} aria-hidden="true" />
                {s.name} <b>{num(s.values[hover])}{unit}</b>
              </span>
            ))}
          </div>
        )}
      </div>
    </figure>
  );
}

/* ---------- 키 입력 ---------- */

function KeyGate({ error, onSubmit }: { error: string; onSubmit: (key: string) => void }) {
  const [value, setValue] = useState("");

  return (
    <main className="ad-gate">
      <form
        className="ad-card ad-gate-card"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim()) onSubmit(value.trim());
        }}
      >
        <Logo />
        <h1>TrendFlow 리포트</h1>
        <p>
          배포자만 보는 화면이에요. Supabase Secrets에 넣은 <code>ADMIN_DASHBOARD_KEY</code> 값을 입력하세요. 키는 이
          브라우저에만 저장돼요.
        </p>
        <label className="ad-field">
          <span>관리자 키</span>
          <input
            type="password"
            autoComplete="current-password"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            autoFocus
          />
        </label>
        {error && (
          <p className="ad-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="ad-btn is-primary" disabled={!value.trim()}>
          리포트 열기
        </button>
      </form>
    </main>
  );
}

function Logo() {
  return (
    <svg width={30} height={30} viewBox="0 0 32 32" aria-hidden="true" className="ad-logo">
      <rect width="32" height="32" rx="9" fill="currentColor" />
      <path d="M7.5 7.5C9.2 17.5 12.5 22.5 25 23.5" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      <circle cx="25" cy="23.5" r="2.4" fill="#fff" />
    </svg>
  );
}

/* ---------- CSV 기록 ---------- */

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const text = rows
    .map((row) =>
      row
        .map((cell) => {
          const v = String(cell ?? "");
          return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
        })
        .join(",")
    )
    .join("\r\n");
  const blob = new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- 대시보드 ---------- */

export function AdminDashboard() {
  const [adminKey, setAdminKey] = useState<string>(() => {
    try {
      return localStorage.getItem(KEY_STORAGE) ?? "";
    } catch {
      return "";
    }
  });
  const [gateError, setGateError] = useState("");
  const [grain, setGrain] = useState<Grain>("day");
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [excluded, setExcluded] = useState(isExcludedBrowser());
  const [queryTab, setQueryTab] = useState<"classic" | "compare">("classic");

  const load = useCallback(
    async (key: string, nextGrain: Grain) => {
      setLoading(true);
      setError("");

      try {
        const response = await fetch(`${supabaseUrl}/functions/v1/admin-report`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: supabaseAnonKey,
            "x-admin-key": key,
          },
          body: JSON.stringify({ grain: nextGrain }),
        });

        const data = await response.json().catch(() => null);

        if (response.status === 401) {
          try {
            localStorage.removeItem(KEY_STORAGE);
          } catch {
            /* 무시 */
          }
          setAdminKey("");
          setReport(null);
          setGateError(data?.message ?? "관리자 키가 맞지 않아요.");
          return;
        }

        if (!response.ok || !data?.ok) {
          throw new Error(data?.message ?? `리포트를 불러오지 못했어요. (${response.status})`);
        }

        setReport(data as Report);
        setLoadedAt(new Date());
      } catch (err) {
        setError(err instanceof Error ? err.message : "리포트를 불러오지 못했어요.");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (adminKey) void load(adminKey, grain);
  }, [adminKey, grain, load]);

  const submitKey = (key: string) => {
    try {
      localStorage.setItem(KEY_STORAGE, key);
    } catch {
      /* 저장 못 하면 이번 방문에만 사용 */
    }
    /* 처음 키를 넣을 때 이 브라우저 방문을 통계에서 빼 둠 */
    if (!isExcludedBrowser()) {
      setExcludedBrowser(true);
      setExcluded(true);
    }
    setGateError("");
    setAdminKey(key);
  };

  const signOut = () => {
    try {
      localStorage.removeItem(KEY_STORAGE);
    } catch {
      /* 무시 */
    }
    setAdminKey("");
    setReport(null);
  };

  const view = useMemo(() => {
    if (!report) return null;

    const ga4 = report.ga4.ok ? report.ga4 : null;
    const firstOk = report.first.ok ? report.first : null;

    const firstBy: Record<string, FirstRow> = {};
    const firstTotal = emptyFirst();

    for (const row of firstOk?.series ?? []) {
      const bucket = (firstBy[row.period] ??= emptyFirst());
      const add = (field: keyof FirstRow) => {
        bucket[field] += row.n;
        firstTotal[field] += row.n;
      };

      if (row.kind === "classic") {
        add("classic");
        if (row.outcome === "ok") add("classicOk");
        else if (row.outcome === "empty") add("classicEmpty");
        else if (row.outcome === "fail") add("classicFail");
        else if (row.outcome === "limit") add("classicLimit");
      } else if (row.kind === "compare") {
        add("compare");
        if (row.outcome === "limit") add("compareLimit");
      }
    }

    const rows = report.periods.map((period) => ({
      period,
      label: periodLabel(report.grain, period),
      ga: ga4?.series[period],
      first: firstBy[period] ?? emptyFirst(),
    }));

    return { ga4, firstOk, rows, firstTotal };
  }, [report]);

  if (!adminKey) {
    return <KeyGate error={gateError} onSubmit={submitKey} />;
  }

  const toggleExcluded = () => {
    const next = !excluded;
    setExcludedBrowser(next);
    setExcluded(next);
  };

  const exportCsv = () => {
    if (!report || !view) return;
    const header = [
      "기간",
      "방문자",
      "신규 방문자",
      "세션",
      "참여 세션",
      "이탈률(%)",
      "페이지 조회",
      "핵심 이벤트",
      "첫 버전 검색",
      "분석 성공",
      "결과 없음",
      "분석 실패",
      "한도 초과",
      "키워드 조합 비교",
    ];
    const body = view.rows.map(({ period, ga, first }) => {
      const b = bounce(ga);
      return [
        period,
        ga?.activeUsers ?? "",
        ga?.newUsers ?? "",
        ga?.sessions ?? "",
        ga?.engagedSessions ?? "",
        b === null ? "" : (b * 100).toFixed(1),
        ga?.screenPageViews ?? "",
        ga?.keyEvents ?? "",
        first.classic,
        first.classicOk,
        first.classicEmpty,
        first.classicFail,
        first.classicLimit,
        first.compare,
      ];
    });
    downloadCsv(`trendflow-report-${report.grain}-${report.from}_${report.to}.csv`, [header, ...body]);
  };

  const t = view?.ga4?.totals;
  const ft = view?.firstTotal;
  const classicJudged = ft ? ft.classicOk + ft.classicEmpty + ft.classicFail : 0;
  const queries = view?.firstOk?.top[queryTab] ?? [];

  return (
    <div className="ad">
      <header className="ad-head">
        <div className="ad-brand">
          <Logo />
          <div>
            <strong>TrendFlow 리포트</strong>
            <span>배포자 전용</span>
          </div>
        </div>
        <div className="ad-head-actions">
          <button type="button" className="ad-btn" onClick={() => void load(adminKey, grain)} disabled={loading}>
            {loading ? "불러오는 중" : "새로고침"}
          </button>
          <a className="ad-btn" href="/">
            사이트 보기
          </a>
          <button type="button" className="ad-btn is-ghost" onClick={signOut}>
            키 지우기
          </button>
        </div>
      </header>

      <main className="ad-main">
        <section className="ad-controls" aria-label="기간 단위">
          <div className="ad-seg" role="tablist">
            {(Object.keys(GRAIN_LABEL) as Grain[]).map((g) => (
              <button
                key={g}
                type="button"
                role="tab"
                aria-selected={grain === g}
                className={grain === g ? "is-on" : ""}
                onClick={() => setGrain(g)}
              >
                {GRAIN_LABEL[g]}
              </button>
            ))}
          </div>
          <p className="ad-range">
            {GRAIN_RANGE[grain]}
            {report && (
              <span>
                {report.from} 부터 {report.to} 까지 (한국 시간)
              </span>
            )}
          </p>
          <label className="ad-toggle">
            <input type="checkbox" checked={excluded} onChange={toggleExcluded} />
            <span>이 브라우저 방문은 통계에서 빼기</span>
          </label>
        </section>

        {error && (
          <p className="ad-banner is-error" role="alert">
            {error}
          </p>
        )}

        {report && !report.ga4.ok && <p className="ad-banner">{report.ga4.message}</p>}
        {report && !report.first.ok && <p className="ad-banner is-error">{report.first.message}</p>}

        {!report && loading && <p className="ad-loading">리포트를 불러오는 중이에요</p>}

        {report && view && (
          <>
            <section className="ad-kpi-groups">
              <div className="ad-kpi-group">
                <h2>방문 <span>GA4</span></h2>
                <div className="ad-kpis">
                  <Kpi label="방문자" value={t ? num(t.activeUsers) : "연결 전"} sub={t ? `신규 ${num(t.newUsers)}` : undefined} />
                  <Kpi label="세션" value={t ? num(t.sessions) : "연결 전"} sub={t ? `페이지 조회 ${num(t.screenPageViews)}` : undefined} />
                  <Kpi
                    label="이탈률"
                    value={t && t.sessions ? pct(t.sessions - t.engagedSessions, t.sessions) : t ? "없음" : "연결 전"}
                    sub="10초 안에 이벤트 없이 나간 세션"
                  />
                  <Kpi
                    label="방문자당 참여 시간"
                    value={t ? duration(t.activeUsers ? t.userEngagementDuration / t.activeUsers : 0) : "연결 전"}
                    sub={t ? `핵심 이벤트 ${num(t.keyEvents)}` : undefined}
                  />
                </div>
              </div>
              <div className="ad-kpi-group">
                <h2>사용 <span>자체 기록</span></h2>
                <div className="ad-kpis">
                  <Kpi label="첫 버전 검색" value={num(ft?.classic)} sub={`한도 초과 ${num(ft?.classicLimit)}`} />
                  <Kpi
                    label="분석 성공률"
                    value={pct(ft?.classicOk ?? 0, classicJudged)}
                    sub={`성공 ${num(ft?.classicOk)} / 결과 없음 ${num(ft?.classicEmpty)} / 실패 ${num(ft?.classicFail)}`}
                  />
                  <Kpi label="키워드 조합 비교" value={num(ft?.compare)} sub="LAB 키워드 조합 탭" />
                </div>
              </div>
            </section>

            <section className="ad-grid-2">
              <div className="ad-card">
                <LineChart
                  title="방문 추이"
                  unit=""
                  labels={view.rows.map((r) => r.label)}
                  series={[
                    { name: "방문자", values: view.rows.map((r) => r.ga?.activeUsers ?? 0) },
                    { name: "세션", values: view.rows.map((r) => r.ga?.sessions ?? 0) },
                  ]}
                />
                <p className="ad-note">GA4 수치예요. 최근 1~2일 값은 처리 중이라 나중에 늘어날 수 있어요.</p>
              </div>
              <div className="ad-card">
                <LineChart
                  title="검색 추이"
                  unit="회"
                  labels={view.rows.map((r) => r.label)}
                  series={[
                    { name: "첫 버전 검색", values: view.rows.map((r) => r.first.classic) },
                    { name: "키워드 조합 비교", values: view.rows.map((r) => r.first.compare) },
                  ]}
                />
                <p className="ad-note">서버에 직접 남긴 자체 기록이에요. 광고 차단과 상관없이 모두 잡혀요.</p>
              </div>
            </section>

            <section className="ad-card">
              <div className="ad-card-head">
                <h2>기간별 기록</h2>
                <button type="button" className="ad-btn" onClick={exportCsv}>
                  CSV로 내려받기
                </button>
              </div>
              <div className="ad-table-wrap is-tall">
                <table className="ad-table">
                  <thead>
                    <tr>
                      <th scope="col">기간</th>
                      <th scope="col">방문자</th>
                      <th scope="col">세션</th>
                      <th scope="col">이탈률</th>
                      <th scope="col">페이지 조회</th>
                      <th scope="col">첫 버전 검색</th>
                      <th scope="col">분석 성공</th>
                      <th scope="col">한도 초과</th>
                      <th scope="col">키워드 비교</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...view.rows].reverse().map(({ period, label, ga, first }) => {
                      const b = bounce(ga);
                      return (
                        <tr key={period}>
                          <th scope="row">
                            {label}
                            <small>{period}</small>
                          </th>
                          <td>{ga ? num(ga.activeUsers) : "0"}</td>
                          <td>{ga ? num(ga.sessions) : "0"}</td>
                          <td>{b === null ? "없음" : `${(b * 100).toFixed(1)}%`}</td>
                          <td>{ga ? num(ga.screenPageViews) : "0"}</td>
                          <td>{num(first.classic)}</td>
                          <td>{num(first.classicOk)}</td>
                          <td>{num(first.classicLimit)}</td>
                          <td>{num(first.compare)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="ad-grid-2">
              <div className="ad-card">
                <div className="ad-card-head">
                  <h2>많이 입력한 검색어</h2>
                  <div className="ad-seg is-small" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={queryTab === "classic"}
                      className={queryTab === "classic" ? "is-on" : ""}
                      onClick={() => setQueryTab("classic")}
                    >
                      첫 버전
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={queryTab === "compare"}
                      className={queryTab === "compare" ? "is-on" : ""}
                      onClick={() => setQueryTab("compare")}
                    >
                      키워드 조합
                    </button>
                  </div>
                </div>
                {queries.length ? (
                  <ol className="ad-rank">
                    {queries.map((q) => (
                      <li key={q.query}>
                        <span className="ad-rank-q">{q.query}</span>
                        <span className="ad-rank-bar" aria-hidden="true">
                          <i style={{ width: `${(q.n / queries[0].n) * 100}%` }} />
                        </span>
                        <span className="ad-rank-n">
                          {num(q.n)}회
                          {queryTab === "classic" && <small>성공 {num(q.ok)}</small>}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="ad-empty">이 기간에 입력된 검색어가 없어요</p>
                )}
                <p className="ad-note">이메일과 전화번호 모양은 저장 전에 지우고 30자까지만 남겨요.</p>
              </div>

              <div className="ad-card">
                <h2>유입 경로</h2>
                {view.ga4?.sources.length ? (
                  <div className="ad-table-wrap">
                    <table className="ad-table is-compact">
                      <thead>
                        <tr>
                          <th scope="col">소스 / 매체</th>
                          <th scope="col">세션</th>
                          <th scope="col">방문자</th>
                          <th scope="col">참여율</th>
                        </tr>
                      </thead>
                      <tbody>
                        {view.ga4.sources.map((s) => (
                          <tr key={s.sessionSourceMedium}>
                            <th scope="row">{s.sessionSourceMedium}</th>
                            <td>{num(s.sessions)}</td>
                            <td>{num(s.activeUsers)}</td>
                            <td>{pct(s.engagedSessions, s.sessions)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="ad-empty">{view.ga4 ? "이 기간에 유입 기록이 없어요" : "GA4 연결 후 보여요"}</p>
                )}
                <p className="ad-note">인스타 광고 링크에 utm_source와 utm_medium을 붙여야 여기서 구분돼요.</p>
              </div>
            </section>

            <section className="ad-grid-2">
              <div className="ad-card">
                <h2>이벤트 클릭 수</h2>
                {view.ga4?.events.length ? (
                  <div className="ad-table-wrap">
                    <table className="ad-table is-compact">
                      <thead>
                        <tr>
                          <th scope="col">이벤트</th>
                          <th scope="col">횟수</th>
                          <th scope="col">사용자</th>
                        </tr>
                      </thead>
                      <tbody>
                        {view.ga4.events.map((e) => (
                          <tr key={e.eventName}>
                            <th scope="row">
                              {EVENT_LABEL[e.eventName] ?? e.eventName}
                              <small>{e.eventName}</small>
                            </th>
                            <td>{num(e.eventCount)}</td>
                            <td>{num(e.totalUsers)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="ad-empty">{view.ga4 ? "이 기간에 이벤트가 없어요" : "GA4 연결 후 보여요"}</p>
                )}
              </div>

              <div className="ad-card">
                <h2>기기</h2>
                {view.ga4?.devices.length ? (
                  <ul className="ad-devices">
                    {view.ga4.devices.map((d) => (
                      <li key={d.deviceCategory}>
                        <span>{{ mobile: "모바일", desktop: "PC", tablet: "태블릿" }[d.deviceCategory] ?? d.deviceCategory}</span>
                        <strong>{pct(d.sessions, view.ga4?.totals.sessions ?? 0)}</strong>
                        <small>세션 {num(d.sessions)}</small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="ad-empty">{view.ga4 ? "이 기간에 기록이 없어요" : "GA4 연결 후 보여요"}</p>
                )}
                <p className="ad-note">
                  기간 단위 방문자는 그 기간에 한 번 이상 온 사람 수예요. 일별 방문자를 더한 값과 다를 수 있어요.
                </p>
              </div>
            </section>

            {loadedAt && (
              <p className="ad-foot">
                {loadedAt.toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" })} 기준
              </p>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="ad-kpi">
      <span className="ad-kpi-label">{label}</span>
      <strong>{value}</strong>
      {sub && <small>{sub}</small>}
    </div>
  );
}
