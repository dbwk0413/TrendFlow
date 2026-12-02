// @ts-nocheck

/* =========================================================
   verify-keywords (PRO 전용)

   롱테일 바구니에 모은 키워드(최대 20개)의
   최근 12주 NAVER 검색 관심도 추이를 한 번에 확인합니다.

   - 키워드마다 "최근 6주 평균 - 이전 6주 평균"으로 방향을 판단
   - 데이터랩 값은 같은 요청(최대 5개 묶음) 안에서만 상대 비교가 가능하므로
     키워드 간 절대 크기 비교가 아닌 '방향(상승/하락/변화 적음/데이터 없음)'만 제공
   - 검증 1회 = 하루 사용량 1회 (실패 시 환불)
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

const MAX_KEYWORDS = 20;
const GROUPS_PER_REQUEST = 5;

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

function getAdminClient() {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Supabase 서버 환경변수(SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)가 없습니다."
    );
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function getRequestUser(req, admin) {
  const token = (req.headers.get("Authorization") ?? "")
    .replace(/^Bearer\s+/i, "")
    .trim();

  if (!token) return null;

  const { data, error } = await admin.auth.getUser(token);

  return error || !data?.user ? null : data.user;
}

function judge(ratios) {
  if (!ratios.length || ratios.every((value) => value === 0)) {
    return { direction: "no_data", change: 0 };
  }

  const middle = Math.max(1, Math.floor(ratios.length / 2));
  const change =
    average(ratios.slice(middle)) - average(ratios.slice(0, middle));

  return {
    direction: change >= 3 ? "up" : change <= -3 ? "down" : "flat",
    change: Math.round(change * 10) / 10,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  /*
   * 실시간 분석 스위치 (기본 꺼짐)
   * 네이버 검색 API 이용 조건을 확인하는 동안 공개 호출을 막습니다.
   * 다시 열 때: Supabase Secrets에 ANALYSIS_ENABLED=true 추가
   */
  if (Deno.env.get("ANALYSIS_ENABLED") !== "true") {
    return jsonResponse(
      {
        ok: false,
        error: "ANALYSIS_PAUSED",
        message: "실시간 분석은 지금 잠시 닫혀 있어요.",
      },
      503
    );
  }

  let admin = null;
  let reservation = null;

  try {
    const body = await req.json();

    const keywords = [
      ...new Set(
        (Array.isArray(body?.keywords) ? body.keywords : [])
          .map((item) => String(item ?? "").replace(/\s+/g, " ").trim().slice(0, 40))
          .filter(Boolean)
      ),
    ].slice(0, MAX_KEYWORDS);

    if (!keywords.length) {
      return jsonResponse({ ok: false, error: "검증할 키워드가 없습니다." }, 400);
    }

    const clientId = Deno.env.get("NAVER_CLIENT_ID");
    const clientSecret = Deno.env.get("NAVER_CLIENT_SECRET");

    if (!clientId || !clientSecret) {
      throw new Error("NAVER API 키가 없습니다.");
    }

    admin = getAdminClient();

    const user = await getRequestUser(req, admin);

    if (!user) {
      return jsonResponse(
        {
          ok: false,
          error: "AUTH_REQUIRED",
          message: "세션이 만료되었습니다. 페이지를 새로고침해 주세요.",
        },
        401
      );
    }

    const { data: profile } = await admin
      .from("profiles")
      .select("plan")
      .eq("id", user.id)
      .maybeSingle();

    if (user.is_anonymous || profile?.plan !== "pro") {
      return jsonResponse(
        {
          ok: false,
          error: "PRO_REQUIRED",
          message: "바구니 키워드 한 번에 검증하기는 PRO 전용 기능이에요.",
        },
        403
      );
    }

    const { data: usageData, error: usageError } = await admin.rpc(
      "consume_usage",
      { p_user_id: user.id, p_is_anonymous: false }
    );

    if (usageError) {
      throw new Error(`사용량 확인 실패: ${usageError.message}`);
    }

    const usageRow = Array.isArray(usageData) ? usageData[0] : usageData;

    if (!usageRow?.allowed) {
      return jsonResponse(
        {
          ok: false,
          error: "LIMIT_EXCEEDED",
          message: "오늘 사용 가능한 횟수를 모두 사용했어요.",
        },
        429
      );
    }

    reservation = { userId: user.id, usageDate: usageRow.usage_date };

    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(endDate.getDate() - 84);

    const results = [];

    for (let index = 0; index < keywords.length; index += GROUPS_PER_REQUEST) {
      const batch = keywords.slice(index, index + GROUPS_PER_REQUEST);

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
          keywordGroups: batch.map((keyword) => ({
            groupName: keyword,
            keywords: [keyword],
          })),
        }),
      });

      const raw = await response.text();

      if (!response.ok) {
        throw new Error(`Search Trend API ${response.status}: ${raw}`);
      }

      const data = JSON.parse(raw);

      for (const keyword of batch) {
        const found = data.results?.find((item) => item.title === keyword);
        const ratios = (found?.data ?? []).map((point) => Number(point.ratio) || 0);

        results.push({ keyword, ...judge(ratios) });
      }
    }

    return jsonResponse({
      ok: true,
      results,
      usage: {
        used: usageRow.usage_limit - usageRow.remaining,
        limit: usageRow.usage_limit,
        remaining: usageRow.remaining,
        plan: usageRow.plan,
      },
    });
  } catch (error) {
    console.error(error);

    if (admin && reservation) {
      try {
        await admin.rpc("refund_usage", {
          p_user_id: reservation.userId,
          p_usage_date: reservation.usageDate,
        });
      } catch (refundError) {
        console.error("사용량 환불 실패:", refundError);
      }
    }

    return jsonResponse(
      {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      },
      500
    );
  }
});
