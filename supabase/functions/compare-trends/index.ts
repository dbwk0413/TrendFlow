// @ts-nocheck

/* =========================================================
   compare-trends (공개 / 로그인 불필요)

   "직접 만들어 보기"에서 사용자가 직접 조합한 키워드(최대 5개)의
   최근 12주 네이버 데이터랩 검색 추이를 한 번에 비교합니다.

   - AI를 쓰지 않습니다. 사용자가 입력한 키워드를 데이터랩에 조회만 합니다.
   - 한 요청 안의 값은 서로 같은 기준(최댓값 100)이라 크기 비교가 가능합니다.
   - 방향 판정: 최근 6주 평균과 이전 6주 평균의 변화율
       +15% 이상 상승 / -15% 이하 하락 / 그 사이 변화 적음
       값이 모두 0이거나 비어 있으면 '검색 신호 약함'
   - 남용 방지: 접속 IP를 복원할 수 없는 해시로 바꿔 하루 횟수를 제한하고
     네이버 API 호출 전체에도 일일 상한을 둡니다. (실패하면 횟수 환불)
   - 끄기: Supabase Secrets에 TREND_COMPARE_ENABLED=false
========================================================= */

import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const NAVER_TREND_URL =
  "https://naverapihub.apigw.ntruss.com/search-trend/v1/search";

const MAX_KEYWORDS = 5;
const MAX_KEYWORD_LENGTH = 30;
const WEEKS = 12;
const CHANGE_THRESHOLD = 0.15;

function jsonResponse(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function formatDate(date) {
  return date.toISOString().slice(0, 10);
}

function average(values) {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
}

function readLimit(name, fallback) {
  const value = Number(Deno.env.get(name));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

/* 사용자가 보낸 키워드 정리: 공백 정리 / 제어문자 제거 / 중복 제거 / 최대 5개 */
export function cleanKeywords(input) {
  if (!Array.isArray(input)) return [];

  const seen = new Set();
  const result = [];

  for (const item of input) {
    const keyword = String(item ?? "")
      .replace(/[\u0000-\u001F\u007F]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_KEYWORD_LENGTH);

    if (!keyword || seen.has(keyword)) continue;

    seen.add(keyword);
    result.push(keyword);

    if (result.length >= MAX_KEYWORDS) break;
  }

  return result;
}

/* 방향 판정 */
export function judge(ratios) {
  const values = ratios.map((value) => Number(value) || 0);

  if (!values.length || values.every((value) => value === 0)) {
    return { direction: "weak", change: null };
  }

  const middle = Math.max(1, Math.floor(values.length / 2));
  const before = average(values.slice(0, middle));
  const after = average(values.slice(middle));

  if (before === 0) {
    // 이전 기간에 신호가 없다가 최근에 잡히기 시작한 경우
    return { direction: after > 0 ? "up" : "weak", change: null };
  }

  const change = (after - before) / before;

  return {
    direction:
      change >= CHANGE_THRESHOLD
        ? "up"
        : change <= -CHANGE_THRESHOLD
          ? "down"
          : "flat",
    change: Math.round(change * 1000) / 10,
  };
}

/* 접속 IP → 하루 한도용 해시 (원래 IP는 저장하지 않음) */
async function hashIp(req) {
  const forwarded = req.headers.get("x-forwarded-for") ?? "";
  const ip =
    forwarded.split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    req.headers.get("cf-connecting-ip") ||
    "unknown";

  const salt =
    Deno.env.get("IP_HASH_SALT") ||
    (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").slice(-24) ||
    "trendflow";

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${salt}:${ip}`)
  );

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

async function logEvent(admin, outcome, keywords) {
  if (!admin) return;

  try {
    await admin.rpc("log_tf_events", {
      p_kind: "compare",
      p_outcome: outcome,
      p_queries: keywords?.length ? keywords : null,
    });
  } catch (error) {
    console.error("기록 실패:", error);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  if (Deno.env.get("TREND_COMPARE_ENABLED") === "false") {
    return jsonResponse(
      {
        ok: false,
        error: "COMPARE_PAUSED",
        message: "검색 추이 비교는 지금 잠시 닫혀 있어요.",
      },
      503
    );
  }

  if (req.method !== "POST") {
    return jsonResponse(
      { ok: false, error: "METHOD_NOT_ALLOWED", message: "POST로 요청해 주세요." },
      405
    );
  }

  let admin = null;
  let ipHash = null;
  let reserved = false;
  let keywords = [];

  try {
    const body = await req.json().catch(() => ({}));
    keywords = cleanKeywords(body?.keywords);

    if (!keywords.length) {
      return jsonResponse(
        { ok: false, error: "NO_KEYWORDS", message: "비교할 키워드를 골라 주세요." },
        400
      );
    }

    const clientId = Deno.env.get("NAVER_CLIENT_ID");
    const clientSecret = Deno.env.get("NAVER_CLIENT_SECRET");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!clientId || !clientSecret || !supabaseUrl || !serviceRoleKey) {
      throw new Error("서버 환경변수가 없습니다.");
    }

    admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    ipHash = await hashIp(req);

    const ipLimit = readLimit("TREND_COMPARE_IP_DAILY", 20);
    const globalLimit = readLimit("TREND_COMPARE_GLOBAL_DAILY", 300);

    const { data: usageData, error: usageError } = await admin.rpc(
      "consume_trend_compare",
      {
        p_ip_hash: ipHash,
        p_ip_limit: ipLimit,
        p_global_limit: globalLimit,
      }
    );

    if (usageError) {
      throw new Error(`사용량 확인 실패: ${usageError.message}`);
    }

    const usage = Array.isArray(usageData) ? usageData[0] : usageData;

    if (!usage?.allowed) {
      await logEvent(admin, "limit", keywords);
      return jsonResponse(
        {
          ok: false,
          error: "LIMIT_EXCEEDED",
          message:
            usage?.reason === "global_limit"
              ? "오늘 준비된 비교 횟수가 모두 소진됐어요. 내일 다시 시도해 주세요."
              : `검색 추이 비교는 하루 ${ipLimit}번까지 할 수 있어요. 내일 다시 시도해 주세요.`,
        },
        429
      );
    }

    reserved = true;

    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(endDate.getDate() - WEEKS * 7);

    const response = await fetch(NAVER_TREND_URL, {
      method: "POST",
      headers: {
        "X-NCP-APIGW-API-KEY-ID": clientId,
        "X-NCP-APIGW-API-KEY": clientSecret,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        startDate: formatDate(startDate),
        endDate: formatDate(endDate),
        timeUnit: "week",
        keywordGroups: keywords.map((keyword) => ({
          groupName: keyword,
          keywords: [keyword],
        })),
      }),
    });

    const raw = await response.text();

    if (!response.ok) {
      throw new Error(`Search Trend API ${response.status}: ${raw.slice(0, 200)}`);
    }

    const data = JSON.parse(raw);

    /* 모든 키워드가 같은 주간 축을 쓰도록 날짜 목록을 합칩니다 */
    const periodSet = new Set();

    for (const item of data.results ?? []) {
      for (const point of item.data ?? []) {
        if (point?.period) periodSet.add(point.period);
      }
    }

    const periods = Array.from(periodSet).sort();

    const results = keywords.map((keyword) => {
      const found = (data.results ?? []).find(
        (item) => item.title === keyword
      );

      const byPeriod = new Map(
        (found?.data ?? []).map((point) => [
          point.period,
          Number(point.ratio) || 0,
        ])
      );

      const series = periods.map((period) => byPeriod.get(period) ?? 0);

      return {
        keyword,
        series,
        ...judge(series),
      };
    });

    await logEvent(admin, "ok", keywords);

    return jsonResponse({
      ok: true,
      periods,
      results,
      source: "네이버 데이터랩 검색어 트렌드",
      remaining: Math.max(0, ipLimit - Number(usage.ip_used ?? 0)),
    });
  } catch (error) {
    console.error(error);

    if (admin && reserved) {
      try {
        await admin.rpc("refund_trend_compare", { p_ip_hash: ipHash });
      } catch (refundError) {
        console.error("비교 횟수 환불 실패:", refundError);
      }
    }

    await logEvent(admin, "fail", keywords);

    return jsonResponse(
      {
        ok: false,
        error: "COMPARE_FAILED",
        message: "검색 추이를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
      },
      500
    );
  }
});
