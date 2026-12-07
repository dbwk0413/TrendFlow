// @ts-nocheck

/* =========================================================
   admin-report

   배포자 전용 리포트 대시보드(#admin)의 데이터를 모읍니다.

   1. GA4 Data API: 방문자 세션 이탈률 유입 경로 이벤트 기기
   2. 자체 수집 기록(tf_events): 검색 수 결과 분포 많이 입력한 검색어

   보호
   - 요청 헤더 x-admin-key 가 Supabase Secrets 의 ADMIN_DASHBOARD_KEY 와 같을 때만 응답
   - GA4 서비스 계정 키는 이 함수 안에서만 씁니다 (화면 코드에 없음)

   필요한 Secrets
   - ADMIN_DASHBOARD_KEY        24자 이상 아무 문자열
   - GA4_PROPERTY_ID            GA4 속성 ID (숫자)
   - GA4_SERVICE_ACCOUNT_JSON   Google Cloud 서비스 계정 키 JSON 전체
   GA4 값이 없으면 자체 수집 기록만 돌려줍니다.
========================================================= */

import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-admin-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const GRAINS = {
  day: { ga4: "date", count: 30 },
  week: { ga4: "isoYearIsoWeek", count: 12 },
  month: { ga4: "yearMonth", count: 12 },
  year: { ga4: "year", count: 5 },
};

const GA4_METRICS = [
  "activeUsers",
  "newUsers",
  "sessions",
  "engagedSessions",
  "screenPageViews",
  "userEngagementDuration",
  "eventCount",
  "keyEvents",
];

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GA4_URL = "https://analyticsdata.googleapis.com/v1beta/properties";

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/* ---------- 관리자 키 확인 (길이와 상관없이 같은 시간에 비교) ---------- */

async function sha256(text) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text)
  );
  return new Uint8Array(digest);
}

async function sameSecret(given, expected) {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

/* ---------- 날짜 (한국 시간 기준 달력 날짜) ---------- */

function todayKst() {
  const now = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

function isoWeekKey(date) {
  const target = new Date(date.getTime());
  const day = (target.getUTCDay() + 6) % 7; // 월요일 0
  target.setUTCDate(target.getUTCDate() - day + 3); // 그 주의 목요일
  const isoYear = target.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
  const firstDay = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDay + 3);
  const week = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86400000));
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

function periodKey(grain, date) {
  if (grain === "week") return isoWeekKey(date);
  if (grain === "month") return ymd(date).slice(0, 7);
  if (grain === "year") return ymd(date).slice(0, 4);
  return ymd(date);
}

export function buildRange(grain, today = todayKst()) {
  const count = GRAINS[grain].count;
  let from;

  if (grain === "day") {
    from = addDays(today, -(count - 1));
  } else if (grain === "week") {
    const monday = addDays(today, -((today.getUTCDay() + 6) % 7));
    from = addDays(monday, -7 * (count - 1));
  } else if (grain === "month") {
    from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (count - 1), 1));
  } else {
    from = new Date(Date.UTC(today.getUTCFullYear() - (count - 1), 0, 1));
  }

  const periods = [];
  for (let d = from; d <= today; d = addDays(d, 1)) {
    const key = periodKey(grain, d);
    if (periods[periods.length - 1] !== key) periods.push(key);
  }

  return { from: ymd(from), to: ymd(today), periods };
}

/* GA4 기간 값 → 자체 기록과 같은 모양 */
export function normalizeGa4Period(grain, value) {
  const v = String(value ?? "");
  if (grain === "day" && v.length === 8) return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
  if (grain === "week" && v.length === 6) return `${v.slice(0, 4)}-W${v.slice(4, 6)}`;
  if (grain === "month" && v.length === 6) return `${v.slice(0, 4)}-${v.slice(4, 6)}`;
  return v;
}

/* ---------- Google 서비스 계정 인증 ---------- */

function base64url(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

let cachedToken = null;

async function googleAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);

  if (cachedToken && cachedToken.email === serviceAccount.client_email && cachedToken.exp - 60 > now) {
    return cachedToken.token;
  }

  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: "https://www.googleapis.com/auth/analytics.readonly",
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    })
  );

  const pem = String(serviceAccount.private_key ?? "")
    .replace(/\\n/g, "\n")
    .replace(/-----[^-]+-----/g, "")
    .replace(/\s+/g, "");

  const der = Uint8Array.from(atob(pem), (char) => char.charCodeAt(0));

  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(`${header}.${claims}`)
  );

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${base64url(signature)}`,
    }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.access_token) {
    throw Object.assign(new Error(`Google 인증 실패 ${response.status}`), { code: "GA4_AUTH" });
  }

  cachedToken = {
    email: serviceAccount.client_email,
    token: data.access_token,
    exp: now + Number(data.expires_in ?? 3600),
  };

  return data.access_token;
}

/* ---------- GA4 보고서 ---------- */

function readRows(report) {
  const dims = (report?.dimensionHeaders ?? []).map((h) => h.name);
  const metrics = (report?.metricHeaders ?? []).map((h) => h.name);

  return (report?.rows ?? []).map((row) => {
    const item = {};
    dims.forEach((name, i) => {
      item[name] = row.dimensionValues?.[i]?.value ?? "";
    });
    metrics.forEach((name, i) => {
      item[name] = Number(row.metricValues?.[i]?.value ?? 0) || 0;
    });
    return item;
  });
}

function emptyMetrics() {
  return Object.fromEntries(GA4_METRICS.map((name) => [name, 0]));
}

async function loadGa4(grain, range) {
  const propertyId = (Deno.env.get("GA4_PROPERTY_ID") ?? "").replace(/\D/g, "");
  const rawAccount = Deno.env.get("GA4_SERVICE_ACCOUNT_JSON") ?? "";

  if (!propertyId || !rawAccount) {
    return {
      ok: false,
      reason: "GA4_NOT_CONFIGURED",
      message: "GA4 연결 전이에요. Supabase Secrets에 GA4_PROPERTY_ID와 GA4_SERVICE_ACCOUNT_JSON을 넣어 주세요.",
    };
  }

  let account;
  try {
    account = JSON.parse(rawAccount);
  } catch {
    return {
      ok: false,
      reason: "GA4_BAD_KEY",
      message: "GA4_SERVICE_ACCOUNT_JSON이 JSON 형식이 아니에요. 키 파일 내용을 전부 그대로 붙여 넣어 주세요.",
    };
  }

  const token = await googleAccessToken(account);
  const dateRanges = [{ startDate: range.from, endDate: range.to }];
  const metrics = GA4_METRICS.map((name) => ({ name }));

  const requests = [
    {
      dateRanges,
      dimensions: [{ name: GRAINS[grain].ga4 }],
      metrics,
      orderBys: [{ dimension: { dimensionName: GRAINS[grain].ga4 } }],
      limit: 1000,
    },
    { dateRanges, metrics },
    {
      dateRanges,
      dimensions: [{ name: "sessionSourceMedium" }],
      metrics: [{ name: "sessions" }, { name: "activeUsers" }, { name: "engagedSessions" }],
      orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      limit: 15,
    },
    {
      dateRanges,
      dimensions: [{ name: "eventName" }],
      metrics: [{ name: "eventCount" }, { name: "totalUsers" }],
      orderBys: [{ metric: { metricName: "eventCount" }, desc: true }],
      limit: 30,
    },
    {
      dateRanges,
      dimensions: [{ name: "deviceCategory" }],
      metrics: [{ name: "sessions" }, { name: "activeUsers" }],
      orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      limit: 5,
    },
  ];

  const response = await fetch(`${GA4_URL}/${propertyId}:batchRunReports`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ requests }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const status = response.status;
    return {
      ok: false,
      reason: status === 403 ? "GA4_NO_ACCESS" : "GA4_ERROR",
      message:
        status === 403
          ? "GA4가 접근을 거절했어요. 서비스 계정 이메일을 GA4 속성에 뷰어로 추가했는지와 Google Analytics Data API를 사용 설정했는지 확인해 주세요."
          : `GA4 응답 오류 (${status}). 속성 ID가 맞는지 확인해 주세요.`,
    };
  }

  const [seriesReport, totalReport, sourceReport, eventReport, deviceReport] = data.reports ?? [];
  const dim = GRAINS[grain].ga4;

  const series = {};
  for (const row of readRows(seriesReport)) {
    const { [dim]: period, ...values } = row;
    series[normalizeGa4Period(grain, period)] = { ...emptyMetrics(), ...values };
  }

  const totals = { ...emptyMetrics(), ...(readRows(totalReport)[0] ?? {}) };

  return {
    ok: true,
    series,
    totals,
    sources: readRows(sourceReport),
    events: readRows(eventReport),
    devices: readRows(deviceReport),
  };
}

/* ---------- 자체 수집 기록 ---------- */

async function loadFirstParty(admin, grain, range) {
  const [series, classic, compare] = await Promise.all([
    admin.rpc("admin_event_series", { p_grain: grain, p_from: range.from, p_to: range.to }),
    admin.rpc("admin_top_queries", { p_kind: "classic", p_from: range.from, p_to: range.to, p_limit: 20 }),
    admin.rpc("admin_top_queries", { p_kind: "compare", p_from: range.from, p_to: range.to, p_limit: 20 }),
  ]);

  const error = series.error || classic.error || compare.error;

  if (error) {
    return {
      ok: false,
      reason: "FIRST_PARTY_ERROR",
      message: "자체 수집 기록을 읽지 못했어요. 마이그레이션 7번 SQL을 실행했는지 확인해 주세요.",
    };
  }

  return {
    ok: true,
    series: (series.data ?? []).map((row) => ({ ...row, n: Number(row.n) || 0 })),
    top: {
      classic: (classic.data ?? []).map((row) => ({ query: row.query, n: Number(row.n) || 0, ok: Number(row.ok_n) || 0 })),
      compare: (compare.data ?? []).map((row) => ({ query: row.query, n: Number(row.n) || 0, ok: Number(row.ok_n) || 0 })),
    },
  };
}

/* ---------- 요청 처리 ---------- */

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  }

  const expected = Deno.env.get("ADMIN_DASHBOARD_KEY") ?? "";

  if (expected.length < 24) {
    return json(
      {
        ok: false,
        error: "ADMIN_NOT_CONFIGURED",
        message: "Supabase Secrets에 ADMIN_DASHBOARD_KEY(24자 이상)를 먼저 넣어 주세요.",
      },
      503
    );
  }

  const given = req.headers.get("x-admin-key") ?? "";

  if (!given || !(await sameSecret(given, expected))) {
    return json({ ok: false, error: "UNAUTHORIZED", message: "관리자 키가 맞지 않아요." }, 401);
  }

  const body = await req.json().catch(() => ({}));
  const grain = Object.hasOwn(GRAINS, body?.grain) ? body.grain : "day";
  const range = buildRange(grain);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const [ga4, first] = await Promise.all([
    loadGa4(grain, range).catch((error) => {
      console.error(error);
      return {
        ok: false,
        reason: error?.code ?? "GA4_ERROR",
        message:
          error?.code === "GA4_AUTH"
            ? "Google 인증에 실패했어요. 서비스 계정 키 JSON을 다시 확인해 주세요."
            : "GA4 데이터를 불러오지 못했어요.",
      };
    }),
    loadFirstParty(admin, grain, range).catch((error) => {
      console.error(error);
      return { ok: false, reason: "FIRST_PARTY_ERROR", message: "자체 수집 기록을 읽지 못했어요." };
    }),
  ]);

  return json({
    ok: true,
    grain,
    from: range.from,
    to: range.to,
    periods: range.periods,
    timezone: "Asia/Seoul",
    ga4,
    first,
  });
});
