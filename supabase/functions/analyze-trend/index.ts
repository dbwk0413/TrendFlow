// @ts-nocheck

import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage",
  "Access-Control-Allow-Methods":
    "GET, POST, PUT, PATCH, DELETE, OPTIONS",
};

const NAVER_NEWS_URL =
  "https://naverapihub.apigw.ntruss.com/search/v1/news";

const NAVER_TREND_URL =
  "https://naverapihub.apigw.ntruss.com/search-trend/v1/search";

const CLOVA_CHAT_URL =
  "https://clovastudio.stream.ntruss.com/v3/chat-completions/HCX-005";

const CLOVA_EMBEDDING_URL =
  "https://clovastudio.stream.ntruss.com/v1/api-tools/embedding/v2";


/* =========================================================
   Auth & Daily Usage

   - verify_jwt는 config.toml에서 false로 두고,
     여기서 사용자 토큰을 직접 검증합니다.
     (익명 로그인 사용자도 정상 JWT를 가집니다)
   - 1회 = 분석 요청 1번. 분석 전에 1회를 예약(차감)하고,
     분석이 실패하면 되돌립니다(refund).
   - 한도 값의 기준은 DB 함수 public.usage_limit() 입니다.
========================================================= */

function jsonResponse(body, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}


function getAdminClient() {
  const supabaseUrl =
    Deno.env.get("SUPABASE_URL");

  const serviceRoleKey =
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Supabase 서버 환경변수(SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)가 없습니다."
    );
  }

  return createClient(
    supabaseUrl,
    serviceRoleKey,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    }
  );
}


async function getRequestUser(req, admin) {
  const authHeader =
    req.headers.get("Authorization") ?? "";

  const token =
    authHeader.replace(/^Bearer\s+/i, "").trim();

  if (!token) {
    return null;
  }

  const { data, error } =
    await admin.auth.getUser(token);

  if (error || !data?.user) {
    return null;
  }

  return data.user;
}


async function consumeUsage(admin, user) {
  const { data, error } =
    await admin.rpc(
      "consume_usage",
      {
        p_user_id: user.id,
        p_is_anonymous: Boolean(user.is_anonymous),
      }
    );

  if (error) {
    throw new Error(
      `사용량 확인 실패: ${error.message}`
    );
  }

  const row =
    Array.isArray(data) ? data[0] : data;

  if (!row) {
    throw new Error(
      "사용량 정보를 받지 못했습니다."
    );
  }

  return row;
}


async function refundUsage(admin, reservation) {
  try {
    await admin.rpc(
      "refund_usage",
      {
        p_user_id: reservation.userId,
        p_usage_date: reservation.usageDate,
      }
    );
  } catch (refundError) {
    console.error(
      "사용량 환불 실패:",
      refundError
    );
  }
}


function toUsagePayload(row, remainingOverride) {
  const remaining =
    remainingOverride ?? row.remaining;

  return {
    used: row.usage_limit - remaining,
    limit: row.usage_limit,
    remaining,
    plan: row.plan,
  };
}


/* =========================================================
   Paywall

   PRO가 아니면 상위 N개 관심사만 전체 공개하고,
   나머지는 내용(키워드·이유·검색어·근거 기사)을 서버에서 제거합니다.
   화면 블러만으로는 개발자도구로 내용을 볼 수 있기 때문입니다.

   PAYWALL_FREE_INTERESTS (Edge Function Secret)
   - 기본 1 → 1번 카드만 공개
   - 5 이상 → 페이월 끄기
========================================================= */

/* =========================================================
   Drill-down (더 파고들기)

   path: 상위 관심사 경로. 예) ["AI 에이전트 업무 자동화"]
   - 무료(비회원 포함): 1단계까지
   - PRO: 3단계까지
========================================================= */

const DRILL_DEPTH_LIMIT = {
  free: 1,
  pro: 3,
};

const INTEREST_CATEGORIES = [
  "대상",
  "상황",
  "문제",
  "해결책",
  "기타",
];

function normalizeCategory(value) {
  const text = String(value ?? "").trim();

  if (INTEREST_CATEGORIES.includes(text)) {
    return text;
  }

  if (/대상|누가|사람|타깃|타겟/.test(text)) return "대상";
  if (/상황|장소|시기|언제|어디/.test(text)) return "상황";
  if (/문제|불편|고민|이슈|리스크/.test(text)) return "문제";
  if (/해결|도구|제품|서비스|방법|툴/.test(text)) return "해결책";

  return "기타";
}

function cleanList(value, maxItems, maxLength) {
  return (Array.isArray(value) ? value : [])
    .map((item) => String(item ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}


function getFreeVisibleCount() {
  const raw = Number(
    Deno.env.get("PAYWALL_FREE_INTERESTS") ?? "1"
  );

  return Number.isFinite(raw) && raw >= 0
    ? Math.floor(raw)
    : 1;
}


function lockInterest(interest, index) {
  return {
    locked: true,
    rank: index + 1,
    keyword: "",
    category:
      interest.category ?? "기타",
    articleCount:
      interest.articleCount ?? 0,
    trend: {
      change:
        interest.trend?.change ?? 0,
    },
    semantic: {
      score:
        interest.semantic?.score ?? 0,
    },
    signal: {
      score:
        interest.signal?.score ?? 0,
    },
  };
}


/* =========================================================
   Utilities
========================================================= */

function cleanHtml(text = "") {
  return String(text)
    .replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'");
}


function formatDate(date) {
  return date.toISOString().slice(0, 10);
}


function average(values) {
  if (!values.length) {
    return 0;
  }

  return (
    values.reduce(
      (sum, value) => sum + value,
      0
    ) / values.length
  );
}


function clamp(value, min, max) {
  return Math.min(
    Math.max(value, min),
    max
  );
}


function round(value, digits = 3) {
  const factor = 10 ** digits;

  return (
    Math.round(value * factor) /
    factor
  );
}


/* =========================================================
   Cosine Similarity
========================================================= */

function cosineSimilarity(a, b) {
  if (
    !Array.isArray(a) ||
    !Array.isArray(b) ||
    a.length === 0 ||
    b.length === 0 ||
    a.length !== b.length
  ) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];

    normA +=
      a[i] * a[i];

    normB +=
      b[i] * b[i];
  }

  if (
    normA === 0 ||
    normB === 0
  ) {
    return 0;
  }

  return (
    dot /
    (
      Math.sqrt(normA) *
      Math.sqrt(normB)
    )
  );
}


/* =========================================================
   HyperCLOVA JSON Parser
========================================================= */

function repairJsonText(text) {
  let repaired = String(text)
    .replace(/\uFEFF/g, "")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/,\s*([}\]])/g, "$1")
    .replace(/}\s*{/g, "},{");

  /*
   * LLM이 객체 속성 사이의 쉼표를 빠뜨린 경우 보정
   * 예:
   * "reason": "..."
   * "articleIds": [1, 2]
   */
  for (let i = 0; i < 4; i++) {
    repaired = repaired.replace(
      /("|\]|\}|-?\d+(?:\.\d+)?|true|false|null)\s*\n(\s*"[^"\n]+"\s*:)/g,
      "$1,\n$2"
    );
  }

  return repaired;
}


function extractJson(text) {
  const cleaned = String(text)
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const start =
    cleaned.indexOf("{");

  const end =
    cleaned.lastIndexOf("}");

  if (
    start === -1 ||
    end === -1 ||
    end < start
  ) {
    throw new Error(
      "HyperCLOVA 응답에서 JSON을 찾지 못했습니다."
    );
  }

  const rawJson =
    cleaned.slice(
      start,
      end + 1
    );

  try {
    return JSON.parse(rawJson);
  } catch (firstError) {
    const repairedJson =
      repairJsonText(rawJson);

    try {
      return JSON.parse(repairedJson);
    } catch (secondError) {
      console.error(
        "HyperCLOVA 원본 JSON:",
        rawJson
      );

      console.error(
        "HyperCLOVA 보정 JSON:",
        repairedJson
      );

      throw new Error(
        `HyperCLOVA가 올바른 JSON 형식으로 응답하지 않았습니다: ${
          secondError instanceof Error
            ? secondError.message
            : String(secondError)
        }`
      );
    }
  }
}


function getClovaText(data) {
  const content =
    data?.result?.message?.content;

  if (
    typeof content === "string"
  ) {
    return content;
  }

  if (
    Array.isArray(content)
  ) {
    return content
      .map((item) => {
        if (
          typeof item === "string"
        ) {
          return item;
        }

        return (
          item?.text ??
          item?.content ??
          ""
        );
      })
      .join("");
  }

  return "";
}


/* =========================================================
   CLOVA Embedding
========================================================= */

async function createEmbedding(
  text,
  clovaApiKey
) {
  const response =
    await fetch(
      CLOVA_EMBEDDING_URL,
      {
        method: "POST",

        headers: {
          Authorization:
            `Bearer ${clovaApiKey}`,

          "X-NCP-CLOVASTUDIO-REQUEST-ID":
            crypto.randomUUID(),

          "Content-Type":
            "application/json",
        },

        body: JSON.stringify({
          text,
        }),
      }
    );

  const raw =
    await response.text();

  if (!response.ok) {
    throw new Error(
      `Embedding API ${response.status}: ${raw}`
    );
  }

  const data =
    JSON.parse(raw);

  const embedding =
    data?.result?.embedding;

  if (
    !Array.isArray(embedding)
  ) {
    throw new Error(
      "Embedding 결과를 받지 못했습니다."
    );
  }

  return embedding;
}


/* =========================================================
   Edge Function
========================================================= */

Deno.serve(async (req) => {

  if (
    req.method === "OPTIONS"
  ) {
    return new Response(
      "ok",
      {
        status: 200,
        headers: corsHeaders,
      }
    );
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


  /*
   * 분석 실패 시 되돌릴 사용량 예약 정보
   */
  let admin = null;
  let reservation = null;


  try {

    /* -----------------------------------------------------
       Request
    ----------------------------------------------------- */

    const body =
      await req.json();

    const query =
      String(
        body?.query ?? ""
      ).trim();

    if (!query) {
      return Response.json(
        {
          ok: false,
          error:
            "검색어를 입력해 주세요.",
        },
        {
          status: 400,
          headers: corsHeaders,
        }
      );
    }

    /*
     * 더 파고들기: 상위 경로와 이미 본 관심사
     */
    /* 깊이 제한은 아래에서 따로 확인하므로 여기서는 넉넉히 받음 */
    const path =
      cleanList(body?.path, 10, 80);

    const exclude =
      cleanList(body?.exclude, 40, 80);

    /* 이번에 실제로 기사를 찾을 주제 */
    const focus =
      path.length
        ? path[path.length - 1]
        : query;


    /* -----------------------------------------------------
       Secrets
    ----------------------------------------------------- */

    const clientId =
      Deno.env.get(
        "NAVER_CLIENT_ID"
      );

    const clientSecret =
      Deno.env.get(
        "NAVER_CLIENT_SECRET"
      );

    const clovaApiKey =
      Deno.env.get(
        "CLOVA_API_KEY"
      );


    if (
      !clientId ||
      !clientSecret
    ) {
      throw new Error(
        "NAVER API 키가 없습니다."
      );
    }


    if (!clovaApiKey) {
      throw new Error(
        "CLOVA API 키가 없습니다."
      );
    }


    /* -----------------------------------------------------
       Auth & Usage
    ----------------------------------------------------- */

    admin =
      getAdminClient();

    const user =
      await getRequestUser(
        req,
        admin
      );

    if (!user) {
      return jsonResponse(
        {
          ok: false,
          error: "AUTH_REQUIRED",
          message:
            "세션이 만료되었습니다. 페이지를 새로고침해 주세요.",
        },
        401
      );
    }

    /*
     * 파고들기 깊이 제한 (횟수 차감 전에 확인)
     */
    if (path.length > 0) {
      const { data: profile } =
        await admin
          .from("profiles")
          .select("plan")
          .eq("id", user.id)
          .maybeSingle();

      const isProUser =
        !user.is_anonymous &&
        profile?.plan === "pro";

      const depthLimit =
        isProUser
          ? DRILL_DEPTH_LIMIT.pro
          : DRILL_DEPTH_LIMIT.free;

      if (path.length > depthLimit) {
        return jsonResponse(
          {
            ok: false,
            error: "DRILL_LIMIT",
            message:
              isProUser
                ? `더 파고들기는 ${DRILL_DEPTH_LIMIT.pro}단계까지 가능해요.`
                : `무료로는 ${DRILL_DEPTH_LIMIT.free}단계까지 파고들 수 있어요. PRO는 ${DRILL_DEPTH_LIMIT.pro}단계까지 가능해요.`,
          },
          403
        );
      }
    }

    const usageRow =
      await consumeUsage(
        admin,
        user
      );

    if (!usageRow.allowed) {
      return jsonResponse(
        {
          ok: false,
          error: "LIMIT_EXCEEDED",
          message:
            "오늘 분석 횟수를 모두 사용했어요.",
          usage:
            toUsagePayload(
              usageRow,
              0
            ),
        },
        429
      );
    }

    reservation = {
      userId: user.id,
      usageDate: usageRow.usage_date,
      row: usageRow,
    };


    /* =====================================================
       STEP 1.
       NAVER News Search
    ===================================================== */

    const newsUrl =
      new URL(
        NAVER_NEWS_URL
      );

    newsUrl.searchParams.set(
      "query",
      focus
    );

    newsUrl.searchParams.set(
      "display",
      "20"
    );

    newsUrl.searchParams.set(
      "start",
      "1"
    );

    newsUrl.searchParams.set(
      "sort",
      "date"
    );

    newsUrl.searchParams.set(
      "format",
      "json"
    );


    const newsResponse =
      await fetch(
        newsUrl,
        {
          headers: {
            "X-NCP-APIGW-API-KEY-ID":
              clientId,

            "X-NCP-APIGW-API-KEY":
              clientSecret,
          },
        }
      );


    const newsRaw =
      await newsResponse.text();


    if (
      !newsResponse.ok
    ) {
      throw new Error(
        `NAVER News API ${newsResponse.status}: ${newsRaw}`
      );
    }


    const newsData =
      JSON.parse(newsRaw);


    const articles =
      (
        newsData.items ?? []
      ).map(
        (
          article,
          index
        ) => ({
          id: index + 1,

          title:
            cleanHtml(
              article.title
            ),

          description:
            cleanHtml(
              article.description
            ),

          link:
            article.link,

          originallink:
            article.originallink,

          pubDate:
            article.pubDate,
        })
      );


    if (
      articles.length === 0
    ) {
      /*
       * 기사가 없으면 CLOVA 분석을 하지 않으므로
       * 이번 요청은 횟수에서 차감하지 않습니다.
       */
      await refundUsage(
        admin,
        reservation
      );

      const refundedRow =
        reservation.row;

      reservation = null;

      return Response.json(
        {
          ok: true,
          query,
          articles: [],
          interests: [],
          path,
          focus,
          usage:
            toUsagePayload(
              refundedRow,
              refundedRow.remaining + 1
            ),
        },
        {
          headers: {
            ...corsHeaders,
            "Content-Type":
              "application/json",
          },
        }
      );
    }


    /* =====================================================
       STEP 2.
       기사 → HyperCLOVA 입력 데이터
    ===================================================== */

    const articleText =
      articles
        .map(
          (article) => `
[기사 ${article.id}]

제목:
${article.title}

내용:
${article.description}
`
        )
        .join("\n");


    /* =====================================================
       STEP 3.
       HyperCLOVA
       Long-tail Interest Extraction
    ===================================================== */

    const systemPrompt = `
당신은 뉴스 데이터를 기반으로
새로운 관심사 신호를 탐색하는
콘텐츠 리서치 분석가입니다.

사용자가 입력한 큰 주제와
최근 관련 기사들을 분석해
향후 독립적인 관심사나 콘텐츠 주제로
발전할 가능성이 있는
롱테일 관심사 후보를 찾아주세요.

단순한 기사 요약이 목적이 아닙니다.

아래 기준을 반드시 따르세요.

1.
입력 주제 자체는 후보에서 제외합니다.

2.
너무 넓고 일반적인 단어를
후보로 선택하지 않습니다.

3.
단순 회사명이나 인물명만
후보로 선택하지 않습니다.

4.
실제 기사에서 반복적으로 나타나거나
의미 있는 맥락을 가진 주제를 찾습니다.

5.
각 관심사마다
실제로 사람들이 NAVER에서 검색할 법한
검색어 변형을 3~5개 생성합니다.

6.
검색어 변형은 지나치게 긴 문장이 아니라
실제 검색창에 입력할 법한 표현이어야 합니다.

7.
근거가 된 기사 번호를
articleIds에 입력합니다.

8.
후보는 최대 5개까지 반환합니다.
근거 기사가 부족하면 억지로 채우지 말고 더 적게 반환합니다.

9.
반드시 JSON만 반환합니다.

10.
JSON 문법을 엄격히 지킵니다.
모든 객체 속성과 배열 항목 사이에는 쉼표를 넣고,
문자열은 큰따옴표로 감싸며,
문자열 내부의 큰따옴표가 필요하면 반드시 이스케이프합니다.

11.
마크다운 코드블록, 설명 문장, 주석은 절대 출력하지 않습니다.

13.
각 후보의 category를 아래 중 하나로 정합니다.
- 대상: 특정 사람이나 집단에 관한 관심사 (예: 시니어 유튜버 / 1인 자영업자)
- 상황: 특정 장소나 시기나 맥락 (예: 연말정산 시즌 / 재택근무)
- 문제: 사람들이 겪는 불편이나 고민이나 리스크 (예: AI 저작권 분쟁)
- 해결책: 제품이나 서비스나 방법 (예: 회의록 자동 요약 툴)
- 기타: 위에 해당하지 않는 경우

14.
keyword와 reason 같은 한국어 문장에는 쉼표와 가운뎃점(·)과 줄표(—)를 쓰지 않습니다.
나열이 필요하면 "와/과" 또는 "그리고"로 잇거나 짧은 문장 여러 개로 나눕니다.

12.
응답을 보내기 전에 JSON.parse가 가능한 형태인지 스스로 점검합니다.

형식:

{
  "interests": [
    {
      "keyword": "대표 관심사",
      "searchKeywords": [
        "검색어 1",
        "검색어 2",
        "검색어 3"
      ],
      "reason": "왜 관심사 후보로 선정했는지",
      "category": "대상 | 상황 | 문제 | 해결책 | 기타 중 하나",
      "articleIds": [1, 4, 7]
    }
  ]
}
`;


    const clovaResponse =
      await fetch(
        CLOVA_CHAT_URL,
        {
          method: "POST",

          headers: {
            Authorization:
              `Bearer ${clovaApiKey}`,

            "X-NCP-CLOVASTUDIO-REQUEST-ID":
              crypto.randomUUID(),

            "Content-Type":
              "application/json",
          },

          body: JSON.stringify({
            messages: [
              {
                role: "system",
                content:
                  systemPrompt,
              },

              {
                role: "user",

                content: `
분석 주제:

${query}
${
  path.length
    ? `
탐색 경로 (상위 → 하위):
${[query, ...path].join(" > ")}

지금은 "${focus}" 안에서 더 구체적인 하위 관심사를 찾는 단계입니다.
"${focus}"보다 범위가 좁고 구체적인 후보만 제안하세요.
`
    : ""
}
${
  exclude.length
    ? `
이미 제안된 관심사 (다시 제안하지 마세요):
${exclude.join(", ")}
`
    : ""
}

최근 관련 기사:

${articleText}


위 기사들을 기반으로
검색 트렌드를 추가 검증할 가치가 있는
롱테일 관심사를 최대 5개 추출하세요.
`,
              },
            ],

            topP: 0.8,
            topK: 0,

            maxTokens: 2400,

            temperature: 0.2,

            repetitionPenalty:
              1.1,
          }),
        }
      );


    const clovaRaw =
      await clovaResponse.text();


    if (
      !clovaResponse.ok
    ) {
      throw new Error(
        `CLOVA API ${clovaResponse.status}: ${clovaRaw}`
      );
    }


    const clovaData =
      JSON.parse(clovaRaw);


    const generatedText =
      getClovaText(
        clovaData
      );


    if (!generatedText) {
      throw new Error(
        "HyperCLOVA 응답이 비어 있습니다."
      );
    }


    const parsed =
      extractJson(
        generatedText
      );


    const excludeSet = new Set(
      [query, ...path, ...exclude].map(
        (item) => item.replace(/\s+/g, "").toLowerCase()
      )
    );

    let interests =
      (
        parsed.interests ?? []
      )
        .filter(
          (item) =>
            item?.keyword &&
            !excludeSet.has(
              String(item.keyword)
                .replace(/\s+/g, "")
                .toLowerCase()
            )
        )
        .slice(0, 5)
        .map((item) => ({
          ...item,
          category: normalizeCategory(
            item.category
          ),
        }));


    if (
      interests.length === 0
    ) {
      throw new Error(
        "관심사 후보를 생성하지 못했습니다."
      );
    }


    /* =====================================================
       STEP 4.
       검색어 그룹 정리
    ===================================================== */

    interests =
      interests.map(
        (interest) => {

          let searchKeywords =
            Array.isArray(
              interest.searchKeywords
            )
              ? interest.searchKeywords
              : [];


          searchKeywords = [
            interest.keyword,
            ...searchKeywords,
          ]
            .map(
              (keyword) =>
                String(keyword).trim()
            )
            .filter(Boolean);


          searchKeywords =
            [
              ...new Set(
                searchKeywords
              ),
            ].slice(
              0,
              10
            );


          return {
            ...interest,

            searchKeywords,

            articleIds:
              Array.isArray(
                interest.articleIds
              )
                ? interest.articleIds
                : [],
          };
        }
      );


    /* =====================================================
       STEP 5.
       NAVER Search Trend
       최근 12주
    ===================================================== */

    const endDate =
      new Date();

    const startDate =
      new Date();

    startDate.setDate(
      endDate.getDate() - 84
    );


    const trendBody = {
      startDate:
        formatDate(startDate),

      endDate:
        formatDate(endDate),

      timeUnit:
        "week",

      keywordGroups:
        interests.map(
          (interest) => ({
            groupName:
              interest.keyword,

            keywords:
              interest.searchKeywords,
          })
        ),
    };


    const trendResponse =
      await fetch(
        NAVER_TREND_URL,
        {
          method: "POST",

          headers: {
            "X-NCP-APIGW-API-KEY-ID":
              clientId,

            "X-NCP-APIGW-API-KEY":
              clientSecret,

            "Content-Type":
              "application/json",
          },

          body:
            JSON.stringify(
              trendBody
            ),
        }
      );


    const trendRaw =
      await trendResponse.text();


    if (
      !trendResponse.ok
    ) {
      throw new Error(
        `Search Trend API ${trendResponse.status}: ${trendRaw}`
      );
    }


    const trendData =
      JSON.parse(trendRaw);


    /* =====================================================
       STEP 6.
       Trend Momentum
    ===================================================== */

    interests =
      interests.map(
        (interest) => {

          const trendResult =
            trendData.results?.find(
              (item) =>
                item.title ===
                interest.keyword
            );


          const points =
            trendResult?.data ??
            [];


          const ratios =
            points.map(
              (point) =>
                Number(
                  point.ratio
                )
            );


          const middle =
            Math.max(
              1,
              Math.floor(
                ratios.length / 2
              )
            );


          const previous =
            ratios.slice(
              0,
              middle
            );


          const recent =
            ratios.slice(
              middle
            );


          const previousAverage =
            average(previous);


          const recentAverage =
            average(recent);


          const change =
            recentAverage -
            previousAverage;


          return {
            ...interest,

            articleCount:
              interest.articleIds.length,

            trend: {
              change:
                round(
                  change,
                  1
                ),

              previousAverage:
                round(
                  previousAverage,
                  1
                ),

              recentAverage:
                round(
                  recentAverage,
                  1
                ),

              data: points,
            },
          };
        }
      );


    /* =====================================================
       STEP 7.
       CLOVA Embedding
       원 주제 Vector
    ===================================================== */

    /* 파고들기 중이면 현재 초점 주제와 비교 */
    const queryEmbedding =
      await createEmbedding(
        focus,
        clovaApiKey
      );


    /* =====================================================
       STEP 8.
       관심사 ↔ 기사 의미 검증
    ===================================================== */

    const semanticInterests =
      [];


    for (
      const interest of interests
    ) {

      const candidateText = `
${interest.keyword}

${interest.reason ?? ""}
`.trim();


      const evidenceArticles =
        interest.articleIds
          .map(
            (id) =>
              articles.find(
                (article) =>
                  article.id === id
              )
          )
          .filter(Boolean)
          .slice(0, 5);


      const evidenceText =
        evidenceArticles.length
          ? evidenceArticles
              .map(
                (article) => `
${article.title}

${article.description}
`
              )
              .join("\n")
          : articles
              .slice(0, 3)
              .map(
                (article) => `
${article.title}

${article.description}
`
              )
              .join("\n");


      /*
       * 후보 관심사 vector
       */
      const candidateEmbedding =
        await createEmbedding(
          candidateText,
          clovaApiKey
        );


      /*
       * 근거 기사 vector
       */
      const evidenceEmbedding =
        await createEmbedding(
          evidenceText,
          clovaApiKey
        );


      /*
       * 원래 검색 주제 ↔ 후보 관심사
       */
      const topicSimilarity =
        cosineSimilarity(
          queryEmbedding,
          candidateEmbedding
        );


      /*
       * 후보 관심사 ↔ 실제 근거 기사
       */
      const evidenceSimilarity =
        cosineSimilarity(
          candidateEmbedding,
          evidenceEmbedding
        );


      /*
       * 의미 검증 점수
       *
       * 기사와의 연관성에 조금 더 높은 가중치
       */
      const semanticScore =
        (
          topicSimilarity *
            0.4
        ) +
        (
          evidenceSimilarity *
            0.6
        );


      semanticInterests.push({
        ...interest,

        semantic: {
          topicSimilarity:
            round(
              topicSimilarity,
              3
            ),

          evidenceSimilarity:
            round(
              evidenceSimilarity,
              3
            ),

          score:
            round(
              semanticScore,
              3
            ),
        },
      });
    }


    /* =====================================================
       STEP 9.
       Trend 정규화
    ===================================================== */

    const positiveChanges =
      semanticInterests.map(
        (interest) =>
          Math.max(
            0,
            interest.trend.change
          )
      );


    const maxTrendChange =
      Math.max(
        ...positiveChanges,
        1
      );


    /* =====================================================
       STEP 10.
       최종 Interest Signal Score

       semantic 55%
       trend    30%
       evidence 15%

       프로젝트 내부 휴리스틱
    ===================================================== */

    const finalInterests =
      semanticInterests.map(
        (interest) => {

          const semanticScore =
            clamp(
              interest.semantic.score,
              0,
              1
            );


          const trendScore =
            clamp(
              Math.max(
                0,
                interest.trend.change
              ) /
                maxTrendChange,

              0,
              1
            );


          const evidenceScore =
            clamp(
              interest.articleCount /
                5,

              0,
              1
            );


          const signalScore =
            (
              semanticScore *
                0.55
            ) +
            (
              trendScore *
                0.30
            ) +
            (
              evidenceScore *
                0.15
            );


          return {
            ...interest,

            signal: {
              score:
                Math.round(
                  signalScore *
                    100
                ),

              semanticComponent:
                Math.round(
                  semanticScore *
                    100
                ),

              trendComponent:
                Math.round(
                  trendScore *
                    100
                ),

              evidenceComponent:
                Math.round(
                  evidenceScore *
                    100
                ),
            },
          };
        }
      );


    /* =====================================================
       STEP 11.
       Signal Score 순 정렬
    ===================================================== */

    finalInterests.sort(
      (a, b) =>
        b.signal.score -
        a.signal.score
    );


    /* =====================================================
       STEP 12.
       Paywall (PRO가 아니면 일부 잠금)
    ===================================================== */

    const isPro =
      reservation.row.plan === "pro";

    const freeVisible =
      getFreeVisibleCount();

    const responseInterests =
      isPro
        ? finalInterests
        : finalInterests.map(
            (interest, index) =>
              index < freeVisible
                ? interest
                : lockInterest(
                    interest,
                    index
                  )
          );

    const lockedCount =
      responseInterests.filter(
        (interest) => interest.locked
      ).length;


    /* =====================================================
       STEP 13.
       Response
    ===================================================== */

    return Response.json(
      {
        ok: true,

        query,

        path,

        focus,

        total:
          newsData.total ?? 0,

        articles,

        interests:
          responseInterests,

        paywall: {
          lockedCount,
          freeVisible:
            isPro
              ? finalInterests.length
              : freeVisible,
        },

        pipeline: {
          news:
            true,

          interestExtraction:
            true,

          trendValidation:
            true,

          semanticValidation:
            true,
        },

        methodology: {
          signalScore:
            "semantic 55% + trend momentum 30% + evidence 15%",

          semanticScore:
            "topic similarity 40% + evidence similarity 60%",
        },

        usage:
          toUsagePayload(
            reservation.row
          ),
      },

      {
        headers: {
          ...corsHeaders,

          "Content-Type":
            "application/json",
        },
      }
    );


  } catch (error) {

    console.error(error);


    /*
     * 분석이 실패하면 예약한 1회를 되돌림
     */
    if (admin && reservation) {
      await refundUsage(
        admin,
        reservation
      );

      reservation = null;
    }


    return Response.json(
      {
        ok: false,

        error:
          error instanceof Error
            ? error.message
            : String(error),
      },

      {
        status: 500,

        headers: {
          ...corsHeaders,

          "Content-Type":
            "application/json",
        },
      }
    );
  }
});