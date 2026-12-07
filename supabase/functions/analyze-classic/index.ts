// @ts-nocheck

/* =========================================================
   analyze-classic

   트렌드 플로우 첫 버전(2026-09-17 커밋 6c690ca)의 analyze-trend 로직을
   그대로 쓰고 바깥에 보호 장치만 더한 함수입니다.

   - 로그인 없이 호출합니다 (첫 버전 화면과 같음)
   - 접속 IP를 되돌릴 수 없는 해시로 바꿔 하루 횟수를 제한합니다
       CLASSIC_IP_DAILY       접속자당 하루 (기본 5회)
       CLASSIC_GLOBAL_DAILY   전체 하루 상한 (기본 100회)
   - 분석이 실패하거나 기사가 0건이면 횟수를 돌려줍니다
   - 끄기: Supabase Secrets에 CLASSIC_ANALYSIS_ENABLED=false
   - 결과를 tf_events 표에 한 줄씩 남깁니다 (관리자 리포트용)
       검색어는 DB에서 이메일과 전화번호 모양을 지우고 30자로 자름
========================================================= */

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

async function handleAnalyze(req) {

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
      query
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
      return Response.json(
        {
          ok: true,
          query,
          articles: [],
          interests: [],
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
정확히 5개의 후보만 반환합니다.

9.
반드시 JSON만 반환합니다.

10.
JSON 문법을 엄격히 지킵니다.
모든 객체 속성과 배열 항목 사이에는 쉼표를 넣고,
문자열은 큰따옴표로 감싸며,
문자열 내부의 큰따옴표가 필요하면 반드시 이스케이프합니다.

11.
마크다운 코드블록, 설명 문장, 주석은 절대 출력하지 않습니다.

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


최근 관련 기사:

${articleText}


위 기사들을 기반으로
검색 트렌드를 추가 검증할 가치가 있는
롱테일 관심사 5개를 추출하세요.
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


    let interests =
      (
        parsed.interests ?? []
      )
        .filter(
          (item) =>
            item?.keyword
        )
        .slice(0, 5);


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

    const queryEmbedding =
      await createEmbedding(
        query,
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
       Response
    ===================================================== */

    return Response.json(
      {
        ok: true,

        query,

        total:
          newsData.total ?? 0,

        articles,

        interests:
          finalInterests,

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
}


/* =========================================================
   보호 장치 (첫 버전 이후 추가)
========================================================= */

const QUOTA_SCOPE = "classic";

function guardJson(body, status) {
  return Response.json(body, {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function readLimit(name, fallback) {
  const value = Number(Deno.env.get(name));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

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

async function logEvent(admin, outcome, query) {
  try {
    await admin.rpc("log_tf_events", {
      p_kind: "classic",
      p_outcome: outcome,
      p_queries: query ? [String(query).slice(0, 100)] : null,
    });
  } catch (error) {
    console.error("기록 실패:", error);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  if (Deno.env.get("CLASSIC_ANALYSIS_ENABLED") === "false") {
    return guardJson(
      {
        ok: false,
        error: "ANALYSIS_PAUSED",
        message: "분석은 지금 잠시 닫혀 있어요.",
      },
      503
    );
  }

  if (req.method !== "POST") {
    return guardJson(
      { ok: false, error: "METHOD_NOT_ALLOWED", message: "POST로 요청해 주세요." },
      405
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !serviceRoleKey) {
    return guardJson(
      { ok: false, error: "SERVER_CONFIG", message: "서버 설정을 확인해 주세요." },
      500
    );
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const requestBody = await req.clone().json().catch(() => ({}));
  const query = typeof requestBody?.query === "string" ? requestBody.query.trim() : "";

  const ipHash = await hashIp(req);
  const ipLimit = readLimit("CLASSIC_IP_DAILY", 5);
  const globalLimit = readLimit("CLASSIC_GLOBAL_DAILY", 100);

  const { data: quotaData, error: quotaError } = await admin.rpc(
    "consume_public_quota",
    {
      p_scope: QUOTA_SCOPE,
      p_ip_hash: ipHash,
      p_ip_limit: ipLimit,
      p_global_limit: globalLimit,
    }
  );

  if (quotaError) {
    console.error("사용량 확인 실패:", quotaError);
    return guardJson(
      { ok: false, error: "QUOTA_CHECK_FAILED", message: "잠시 후 다시 시도해 주세요." },
      500
    );
  }

  const quota = Array.isArray(quotaData) ? quotaData[0] : quotaData;

  if (!quota?.allowed) {
    await logEvent(admin, "limit", query);
    return guardJson(
      {
        ok: false,
        error: "LIMIT_EXCEEDED",
        message:
          quota?.reason === "global_limit"
            ? "오늘 준비된 분석 횟수가 모두 소진됐어요. 내일 다시 시도해 주세요."
            : `분석은 하루 ${ipLimit}번까지 할 수 있어요. 내일 다시 시도해 주세요.`,
      },
      429
    );
  }

  const refund = async () => {
    try {
      await admin.rpc("refund_public_quota", {
        p_scope: QUOTA_SCOPE,
        p_ip_hash: ipHash,
      });
    } catch (error) {
      console.error("횟수 환불 실패:", error);
    }
  };

  let response;

  try {
    response = await handleAnalyze(req);
  } catch (error) {
    console.error(error);
    await refund();
    await logEvent(admin, "fail", query);
    return guardJson(
      { ok: false, error: "ANALYZE_FAILED", message: "분석에 실패했어요. 잠시 후 다시 시도해 주세요." },
      500
    );
  }

  /* 실패했거나 기사가 하나도 없으면 횟수를 돌려줌 */
  let outcome = "fail";

  if (response.status === 200) {
    const data = await response.clone().json().catch(() => null);
    if (data?.ok) outcome = data?.articles?.length > 0 ? "ok" : "empty";
  } else if (response.status === 400) {
    outcome = "invalid";
  }

  if (outcome !== "ok") {
    await refund();
  }

  await logEvent(admin, outcome, query);

  return response;
});
