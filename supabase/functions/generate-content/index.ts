// @ts-nocheck

/* =========================================================
   generate-content (PRO 전용)

   관심사 카드 1개 + 근거 기사로
   ① 블로그/브런치 목차 ② 릴스 30초 대본 ③ 메타 광고 카피 3종
   초안을 HyperCLOVA X로 생성합니다.

   - 사용자 토큰 직접 검증 (config.toml verify_jwt = false)
   - PRO가 아니면 403 PRO_REQUIRED
   - 생성 1회 = 하루 사용량 1회 (실패 시 환불)
========================================================= */

import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage",
  "Access-Control-Allow-Methods":
    "POST, OPTIONS",
};

const CLOVA_CHAT_URL =
  "https://clovastudio.stream.ntruss.com/v3/chat-completions/HCX-005";


function jsonResponse(body, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}


function clip(value, max) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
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
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}


async function getRequestUser(req, admin) {
  const token = (req.headers.get("Authorization") ?? "")
    .replace(/^Bearer\s+/i, "")
    .trim();

  if (!token) {
    return null;
  }

  const { data, error } = await admin.auth.getUser(token);

  if (error || !data?.user) {
    return null;
  }

  return data.user;
}


function extractJson(text) {
  const cleaned = String(text)
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");

  if (start === -1 || end === -1 || end < start) {
    throw new Error("HyperCLOVA 응답에서 JSON을 찾지 못했습니다.");
  }

  const raw = cleaned.slice(start, end + 1);

  try {
    return JSON.parse(raw);
  } catch {
    const repaired = raw
      .replace(/[“”]/g, '"')
      .replace(/,\s*([}\]])/g, "$1")
      .replace(/}\s*{/g, "},{");

    return JSON.parse(repaired);
  }
}


function getClovaText(data) {
  const content = data?.result?.message?.content;

  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((item) =>
        typeof item === "string"
          ? item
          : item?.text ?? item?.content ?? ""
      )
      .join("");
  }

  return "";
}


function normalizeContent(parsed) {
  const asList = (value, max) =>
    (Array.isArray(value) ? value : [])
      .map((item) => clip(item, 300))
      .filter(Boolean)
      .slice(0, max);

  const blog = {
    title: clip(parsed?.blog?.title, 120),
    outline: asList(parsed?.blog?.outline, 8),
  };

  const reels = {
    hook: clip(parsed?.reels?.hook, 200),
    scenes: (Array.isArray(parsed?.reels?.scenes) ? parsed.reels.scenes : [])
      .slice(0, 6)
      .map((scene) => ({
        time: clip(scene?.time, 20),
        visual: clip(scene?.visual, 200),
        script: clip(scene?.script, 300),
      }))
      .filter((scene) => scene.script || scene.visual),
    cta: clip(parsed?.reels?.cta, 200),
  };

  const adCopies = (Array.isArray(parsed?.adCopies) ? parsed.adCopies : [])
    .slice(0, 3)
    .map((copy) => ({
      hook: clip(copy?.hook, 120),
      body: clip(copy?.body, 200),
      cta: clip(copy?.cta, 60),
    }))
    .filter((copy) => copy.hook || copy.body);

  if (!blog.outline.length || !reels.scenes.length || !adCopies.length) {
    throw new Error("콘텐츠 초안 형식이 올바르지 않습니다. 다시 시도해 주세요.");
  }

  return { blog, reels, adCopies };
}


const SYSTEM_PROMPT = `
당신은 데이터 기반 콘텐츠 마케터입니다.
주어진 롱테일 관심사와 실제 근거 기사만을 바탕으로
바로 다듬어 쓸 수 있는 콘텐츠와 광고 초안을 만듭니다.

규칙:
1. 근거 기사에 없는 수치나 통계나 인용이나 사실을 만들어내지 않습니다.
2. 과장 광고 표현(최고, 1위, 100% 등 근거 없는 단정)을 쓰지 않습니다.
3. 한국어로, 실제 SNS에서 쓰는 자연스러운 말투로 씁니다.
4. 반드시 아래 JSON 형식만 출력합니다. 마크다운과 설명 문장은 쓰지 않습니다.
5. 한국어 문장에는 쉼표와 가운뎃점(·)과 줄표(—)를 쓰지 않습니다. 나열은 "와/과" 또는 "그리고"로 잇거나 문장을 나눕니다.

형식:
{
  "blog": {
    "title": "블로그/브런치 글 제목",
    "outline": ["1. 도입 ...", "2. ...", "3. ...", "4. ...", "5. 마무리 ..."]
  },
  "reels": {
    "hook": "0~3초 첫 문장",
    "scenes": [
      { "time": "0-3초", "visual": "화면 구성", "script": "대사/자막" },
      { "time": "3-10초", "visual": "...", "script": "..." },
      { "time": "10-20초", "visual": "...", "script": "..." },
      { "time": "20-30초", "visual": "...", "script": "..." }
    ],
    "cta": "마지막 행동 유도 문장"
  },
  "adCopies": [
    { "hook": "첫 줄 후킹", "body": "본문 한 줄", "cta": "버튼 문구" },
    { "hook": "...", "body": "...", "cta": "..." },
    { "hook": "...", "body": "...", "cta": "..." }
  ]
}
`;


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

    const topic = clip(body?.query, 100);
    const keyword = clip(body?.keyword, 80);
    const reason = clip(body?.reason, 400);

    const searchKeywords = (Array.isArray(body?.searchKeywords) ? body.searchKeywords : [])
      .map((item) => clip(item, 40))
      .filter(Boolean)
      .slice(0, 10);

    const articles = (Array.isArray(body?.articles) ? body.articles : [])
      .map((article) => ({
        title: clip(article?.title, 200),
        description: clip(article?.description, 400),
      }))
      .filter((article) => article.title)
      .slice(0, 5);

    if (!keyword) {
      return jsonResponse({ ok: false, error: "관심사 키워드가 없습니다." }, 400);
    }

    const clovaApiKey = Deno.env.get("CLOVA_API_KEY");

    if (!clovaApiKey) {
      throw new Error("CLOVA API 키가 없습니다.");
    }

    /* ----- Auth & PRO 확인 ----- */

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
          message: "콘텐츠와 광고 카피 초안 생성은 PRO 전용 기능이에요.",
        },
        403
      );
    }

    /* ----- 사용량 ----- */

    const { data: usageData, error: usageError } = await admin.rpc(
      "consume_usage",
      {
        p_user_id: user.id,
        p_is_anonymous: false,
      }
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

    reservation = {
      userId: user.id,
      usageDate: usageRow.usage_date,
    };

    /* ----- HyperCLOVA ----- */

    const articleText = articles.length
      ? articles
          .map((article, index) => `[기사 ${index + 1}] ${article.title}\n${article.description}`)
          .join("\n\n")
      : "(근거 기사 없음)";

    const userPrompt = `
분석 주제: ${topic || "(없음)"}
롱테일 관심사: ${keyword}
선정 이유: ${reason || "(없음)"}
관련 검색어: ${searchKeywords.join(", ") || "(없음)"}

근거 기사:
${articleText}

위 관심사로 블로그 목차, 인스타그램 릴스 30초 대본, 메타 광고 카피 3종을 만들어 주세요.
`;

    const clovaResponse = await fetch(CLOVA_CHAT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${clovaApiKey}`,
        "X-NCP-CLOVASTUDIO-REQUEST-ID": crypto.randomUUID(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userPrompt },
        ],
        topP: 0.8,
        topK: 0,
        maxTokens: 2000,
        temperature: 0.5,
        repetitionPenalty: 1.1,
      }),
    });

    const clovaRaw = await clovaResponse.text();

    if (!clovaResponse.ok) {
      throw new Error(`CLOVA API ${clovaResponse.status}: ${clovaRaw}`);
    }

    const content = normalizeContent(
      extractJson(getClovaText(JSON.parse(clovaRaw)))
    );

    return jsonResponse({
      ok: true,
      keyword,
      content,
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
