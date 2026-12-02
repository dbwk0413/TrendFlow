import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./gnb.css";
import "./growth.css";
import {
  supabaseAnonKey,
  supabaseUrl,
} from "./supabaseClient";
import { useAuth } from "./useAuth";
import { Header } from "./components/Header";
import { LoginModal } from "./components/LoginModal";
import { PlanModal } from "./components/PlanModal";
import {
  DRILL_DEPTH_LIMIT,
  PRO_MONTHLY_PRICE,
  PRO_TRIAL_HOURS,
  USAGE_LIMITS,
  isProPlan,
} from "./usageConfig";

/* 비회원이 "가입하고 체험하기"를 누른 뒤 로그인하면 체험을 자동 시작 */
const PENDING_TRIAL_KEY = "trendflow:pending-trial";
const PENDING_TRIAL_TTL_MS = 30 * 60 * 1000;

function markPendingTrial() {
  try {
    sessionStorage.setItem(
      PENDING_TRIAL_KEY,
      String(Date.now())
    );
  } catch {
    /* 저장소를 못 쓰면 수동으로 다시 누르면 됨 */
  }
}

function takePendingTrial() {
  try {
    const raw = sessionStorage.getItem(
      PENDING_TRIAL_KEY
    );

    sessionStorage.removeItem(PENDING_TRIAL_KEY);

    return (
      raw !== null &&
      Date.now() - Number(raw) < PENDING_TRIAL_TTL_MS
    );
  } catch {
    return false;
  }
}
import { useBasket } from "./useBasket";
import {
  BasketDrawer,
  type KeywordVerdict,
} from "./components/BasketDrawer";
import { initAnalytics, track } from "./analytics";
import { EvidenceDrawer } from "./components/EvidenceDrawer";
import {
  ContentDrawer,
  type ContentDraft,
} from "./components/ContentDrawer";
import { getSignalTags } from "./signalTags";

initAnalytics();

/*
 * 서버가 하루 한도 초과(429)를 돌려줬을 때
 */
class UsageLimitError extends Error {}

/*
 * 더 파고들기 깊이 제한(403 DRILL_LIMIT)
 */
class DrillLimitError extends Error {}

type DrillLevel = {
  /* 상위 관심사 경로. 처음 분석은 [] */
  path: string[];
  articles: Article[];
  interests: Interest[];
};

const ALL_CATEGORIES = "전체";


function cleanText(text?: string) {
  if (!text) return "";

  return text
    .replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'");
}

function formatDate(date?: string) {
  if (!date) return "";

  const parsed = new Date(date);

  if (Number.isNaN(parsed.getTime())) {
    return date;
  }

  return parsed.toLocaleDateString("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function similarityPercent(value?: number) {
  return Math.round((value ?? 0) * 100);
}
function getArticleUrl(article: Article) {
  return article.originallink || article.link || "";
}

function getArticleHost(article: Article) {
  const url = getArticleUrl(article);

  if (!url) return "기사 출처";

  try {
    return new URL(url).hostname.replace("www.", "");
  } catch {
    return "기사 출처";
  }
}

function App() {
  const auth = useAuth();

  /* PRO 또는 PRO 체험 중 */
  const isPro = isProPlan(auth.usage?.plan);

  /* 체험을 제안할 수 있는 상태 (비회원은 가입 후 체험) */
  const isGuest = auth.isAnonymous || !auth.user;
  const canOfferTrial =
    !isPro &&
    (isGuest || Boolean(auth.usage?.trialAvailable));

  const [trialNotice, setTrialNotice] =
    useState("");

  const [loginOpen, setLoginOpen] =
    useState(false);

  const [loginReason, setLoginReason] =
    useState<string | undefined>();

  const [planOpen, setPlanOpen] =
    useState(false);

  const [planReason, setPlanReason] =
    useState<string | undefined>();

  const [planSource, setPlanSource] =
    useState<string | undefined>();

  /* 근거 기사 드로어 */
  const [evidenceView, setEvidenceView] =
    useState<{
      keyword: string;
      articles: Article[];
    } | null>(null);

  /* 콘텐츠 기획 드로어 (PRO) */
  const [contentView, setContentView] =
    useState<{
      interest: Interest;
      loading: boolean;
      error: string;
      content: ContentDraft | null;
    } | null>(null);

  /* 관심 주제 등록 */
  const [watchState, setWatchState] =
    useState<{
      status: "idle" | "loading" | "done" | "error";
      message: string;
    }>({ status: "idle", message: "" });

  const openLogin = useCallback(
    (reason?: string) => {
      setPlanOpen(false);
      setLoginReason(reason);
      setLoginOpen(true);
    },
    []
  );

  const openPlans = useCallback(
    (reason?: string, source = "header") => {
      setLoginOpen(false);
      setPlanReason(reason);
      setPlanSource(source);
      setPlanOpen(true);
    },
    []
  );

  /*
   * 유료 기능·잠금 카드 클릭 (결제 의향 측정)
   */
  const openPaywall = useCallback(
    (source: string, reason?: string) => {
      track("paywall_clicked", {
        source,
        plan: auth.usage?.plan ?? "unknown",
      });

      openPlans(reason, source);
    },
    [auth.usage?.plan, openPlans]
  );

  /*
   * 횟수 소진 시: 비회원 → 로그인, 무료 회원 → 요금제
   */
  const openUpgrade = useCallback(() => {
    if (auth.isAnonymous || !auth.user) {
      openLogin(
        `오늘 비회원 분석 ${USAGE_LIMITS.anonymous}회를 모두 사용했어요. 로그인하면 하루 ${USAGE_LIMITS.free}회까지 분석할 수 있어요.`
      );
      return;
    }

    openPlans(
      auth.usage?.plan === "trial"
        ? `오늘 체험 분석 ${auth.usage.limit}회를 모두 사용했어요. 횟수는 매일 자정(한국시간)에 초기화돼요.`
        : `오늘 무료 분석 ${USAGE_LIMITS.free}회를 모두 사용했어요. 횟수는 매일 자정(한국시간)에 초기화돼요.`,
      "limit"
    );
  }, [
    auth.isAnonymous,
    auth.user,
    auth.usage,
    openLogin,
    openPlans,
  ]);

  /*
   * PRO 체험 시작 (회원 1회)
   */
  const startTrial = useCallback(
    async (source: string) => {
      await auth.startTrial();

      track("trial_started", {
        source,
      });

      setTrialNotice(
        `PRO 체험이 시작됐어요 (${PRO_TRIAL_HOURS}시간). 다시 분석하면 숨겨진 관심사까지 모두 열려요.`
      );
    },
    [auth.startTrial]
  );

  /* 로그인 직후 대기 중인 체험 자동 시작 */
  useEffect(() => {
    if (
      isGuest ||
      !auth.usage ||
      !auth.usage.trialAvailable
    ) {
      return;
    }

    if (!takePendingTrial()) {
      return;
    }

    startTrial("signup_redirect").catch((error) => {
      console.error(error);
    });
  }, [isGuest, auth.usage, startTrial]);

  useEffect(() => {
    if (!trialNotice) {
      return;
    }

    const timer = window.setTimeout(() => {
      setTrialNotice("");
    }, 6000);

    return () => {
      window.clearTimeout(timer);
    };
  }, [trialNotice]);

  const [query, setQuery] = useState("");
  const [searchedQuery, setSearchedQuery] = useState("");

  const [loading, setLoading] = useState(false);

  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] =
    useState("분석 준비 중...");

  const [articles, setArticles] = useState<Article[]>([]);
  const [interests, setInterests] = useState<Interest[]>([]);
  const [error, setError] = useState("");

  /* 더 파고들기 기록: 0번 = 처음 분석, 이후 = 파고든 단계 */
  const [history, setHistory] =
    useState<DrillLevel[]>([]);

  const currentPath =
    history.length
      ? history[history.length - 1].path
      : [];

  const [categoryFilter, setCategoryFilter] =
    useState(ALL_CATEGORIES);

  /* 롱테일 바구니 */
  const basket = useBasket(auth.user?.id ?? null);

  const [basketOpen, setBasketOpen] =
    useState(false);

  const [basketToast, setBasketToast] =
    useState("");

  const [verdicts, setVerdicts] =
    useState<Record<string, KeywordVerdict>>({});

  const [verifying, setVerifying] =
    useState(false);

  const [verifyError, setVerifyError] =
    useState("");

  /*
   * 진행률에 따라 현재 Workflow Step 결정
   */
  const currentStep =
    !loading && searchedQuery
      ? 4
      : progress < 15
        ? 0
        : progress < 38
          ? 1
          : progress < 62
            ? 2
            : progress < 80
              ? 3
              : 4;

  const flowSteps = [
    "주제 입력",
    "기사 수집",
    "관심사 추출",
    "트렌드 검증",
    "의미 검증",
  ];

  async function analyze(
    drill?: {
      path: string[];
      exclude: string[];
    },
    overrideKeyword?: string
  ) {
    const keyword = drill
      ? searchedQuery
      : (overrideKeyword ?? query).trim();

    if (!keyword || loading) {
      return;
    }

    const accessToken =
      auth.session?.access_token;

    if (!accessToken) {
      setError(
        auth.authError ||
          "세션을 준비하고 있어요. 잠시 후 다시 시도해 주세요."
      );
      return;
    }

    /*
     * 화면 기준으로 이미 소진됐으면 요청하지 않고 안내
     * (실제 차단은 서버가 다시 확인)
     */
    if (
      auth.usage &&
      auth.usage.remaining <= 0
    ) {
      track("limit_reached", {
        plan: auth.usage.plan,
      });
      openUpgrade();
      return;
    }

    track(
      drill ? "drill_down" : "search_executed",
      {
        plan: auth.usage?.plan ?? "unknown",
        query_length: keyword.length,
        depth: drill?.path.length ?? 0,
      }
    );

    setLoading(true);
    setError("");

    if (drill) {
      /*
       * 파고들 때는 지금 결과를 남겨 두고(실패하면 그대로 보이도록)
       * 진행 상황이 보이게 위로 이동
       */
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      setWatchState({
        status: "idle",
        message: "",
      });

      setArticles([]);
      setInterests([]);
      setSearchedQuery("");
      setHistory([]);
    }

    setProgress(2);
    setProgressLabel("분석 준비 중...");

    /*
     * React가 초기 2% 상태를 먼저 보여주도록
     * 아주 잠깐 기다림
     */
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 80);
    });

    const startedAt = Date.now();

    /*
     * 서버가 완료되기 전까지
     * 최대 92%까지만 올라가는 UX Progress
     */
    const progressTimer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;

      let nextProgress = 2;

      if (elapsed < 700) {
        // 2 → 15
        nextProgress =
          2 + (elapsed / 700) * 13;
      } else if (elapsed < 1800) {
        // 15 → 38
        nextProgress =
          15 +
          ((elapsed - 700) / 1100) * 23;
      } else if (elapsed < 3200) {
        // 38 → 62
        nextProgress =
          38 +
          ((elapsed - 1800) / 1400) * 24;
      } else if (elapsed < 5000) {
        // 62 → 80
        nextProgress =
          62 +
          ((elapsed - 3200) / 1800) * 18;
      } else if (elapsed < 8000) {
        // 80 → 92
        nextProgress =
          80 +
          ((elapsed - 5000) / 3000) * 12;
      } else {
        nextProgress = 92;
      }

      const safeProgress = Math.min(
        92,
        nextProgress
      );

      setProgress(safeProgress);

      if (safeProgress < 15) {
        setProgressLabel("분석 준비 중...");
      } else if (safeProgress < 38) {
        setProgressLabel("관련 기사 수집 중...");
      } else if (safeProgress < 62) {
        setProgressLabel(
          "롱테일 관심사 추출 중..."
        );
      } else if (safeProgress < 80) {
        setProgressLabel(
          "검색 트렌드 검증 중..."
        );
      } else {
        setProgressLabel(
          "의미 연관성 검증 중..."
        );
      }
    }, 60);

    try {
      /*
       * 실제 Supabase 분석 요청
       */
      const requestPromise = fetch(
        `${supabaseUrl}/functions/v1/analyze-trend`,
        {
          method: "POST",

          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
            apikey: supabaseAnonKey,
          },

          body: JSON.stringify({
            query: keyword,
            path: drill?.path ?? [],
            exclude: drill?.exclude ?? [],
          }),
        }
      ).then(async (response) => {
        const responseText =
          await response.text();

        let parsedData: AnalyzeResponse;

        try {
          parsedData =
            JSON.parse(responseText);
        } catch {
          throw new Error(
            `서버 응답을 읽지 못했습니다. (${response.status})`
          );
        }

        if (parsedData?.usage) {
          auth.setUsage(parsedData.usage);
        }

        if (response.status === 429) {
          throw new UsageLimitError(
            parsedData?.message ||
              "오늘 분석 횟수를 모두 사용했어요."
          );
        }

        if (
          response.status === 403 &&
          parsedData?.error === "DRILL_LIMIT"
        ) {
          throw new DrillLimitError(
            parsedData?.message ||
              "더 파고들 수 있는 단계를 넘었어요."
          );
        }

        if (!response.ok) {
          throw new Error(
            parsedData?.message ||
              parsedData?.error ||
              `Edge Function 요청 실패 (${response.status})`
          );
        }

        return parsedData;
      });

      /*
       * 서버가 너무 빨리 끝나도
       * 진행 Animation이 자연스럽게 보이도록
       * 최소 3.5초 유지
       */
      const minimumLoadingTime =
        new Promise<void>((resolve) => {
          window.setTimeout(
            resolve,
            3500
          );
        });

      const [data] =
        await Promise.all([
          requestPromise,
          minimumLoadingTime,
        ]);

      if (!data) {
        throw new Error(
          "서버에서 응답을 받지 못했습니다."
        );
      }

      if (!data.ok) {
        throw new Error(
          data.error ||
            "분석 요청에 실패했습니다."
        );
      }

      window.clearInterval(
        progressTimer
      );

      /*
       * 92 → 100도 단계적으로 마무리
       */
      setProgress(94);
      setProgressLabel("결과 정리 중...");

      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 220);
      });

      setProgress(97);

      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 180);
      });

      setProgress(100);
      setProgressLabel("분석 완료");

      /*
       * 100% 화면을 잠깐 보여준 뒤 결과 노출
       */
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 550);
      });

      setSearchedQuery(keyword);
      setArticles(
        data.articles ?? []
      );
      setInterests(
        data.interests ?? []
      );

      const level: DrillLevel = {
        path: drill?.path ?? [],
        articles: data.articles ?? [],
        interests: data.interests ?? [],
      };

      setHistory((current) =>
        drill ? [...current, level] : [level]
      );

      setCategoryFilter(ALL_CATEGORIES);
    } catch (err) {
      window.clearInterval(
        progressTimer
      );

      setProgressLabel(
        "분석 중 문제가 발생했습니다."
      );

      console.error(err);

      if (err instanceof DrillLimitError) {
        if (isPro) {
          setError(err.message);
        } else {
          openPaywall("drill_depth", err.message);
        }
      } else if (err instanceof UsageLimitError) {
        setError(err.message);
        track("limit_reached", {
          plan: auth.usage?.plan ?? "unknown",
        });
        openUpgrade();
      } else if (
        err instanceof TypeError &&
        err.message.includes("Invalid value")
      ) {
        setError(
          "Edge Function 요청을 만들지 못했습니다. 배포 설정을 확인해 주세요."
        );
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError(
          "분석 중 오류가 발생했습니다."
        );
      }

      /*
       * 실패 시 서버가 횟수를 되돌리므로 배지도 다시 맞춤
       */
      if (
        !(err instanceof UsageLimitError) &&
        !(err instanceof DrillLimitError)
      ) {
        void auth.refreshUsage();
      }
    } finally {
      window.clearInterval(
        progressTimer
      );

      setLoading(false);
    }
  }

  /*
   * 더 파고들기: 이 관심사 안의 세부 관심사 찾기
   */
  function drillInto(interest: Interest) {
    if (loading || !interest.keyword) {
      return;
    }

    const nextPath = [
      ...currentPath,
      interest.keyword,
    ];

    const limit = isPro
      ? DRILL_DEPTH_LIMIT.pro
      : DRILL_DEPTH_LIMIT.free;

    if (nextPath.length > limit) {
      if (isPro) {
        setError(
          `더 파고들기는 ${DRILL_DEPTH_LIMIT.pro}단계까지 가능해요. 경로에서 위 단계를 눌러 다른 관심사를 파 보세요.`
        );
      } else {
        openPaywall(
          "drill_depth",
          `무료로는 ${DRILL_DEPTH_LIMIT.free}단계까지 파고들 수 있어요. PRO는 ${DRILL_DEPTH_LIMIT.pro}단계까지 더 좁혀 볼 수 있어요.`
        );
      }
      return;
    }

    /* 지금까지 본 관심사는 다시 나오지 않게 */
    const exclude = [
      ...new Set(
        history.flatMap((level) =>
          level.interests
            .filter((item) => !item.locked && item.keyword)
            .map((item) => item.keyword)
        )
      ),
    ];

    void analyze({ path: nextPath, exclude });
  }

  /*
   * 경로에서 위 단계로 돌아가기 (다시 요청하지 않음)
   */
  function goToLevel(index: number) {
    const level = history[index];

    if (!level || loading) {
      return;
    }

    setHistory(history.slice(0, index + 1));
    setArticles(level.articles);
    setInterests(level.interests);
    setCategoryFilter(ALL_CATEGORIES);
    setError("");
  }

  /*
   * 롱테일 바구니에 담기
   */
  function addToBasket(keyword: string) {
    const result = basket.add(keyword, [
      searchedQuery,
      ...currentPath,
    ]);

    const message =
      result === true
        ? `‘${keyword}’ 담았어요`
        : result === "full"
          ? "바구니가 가득 찼어요 (최대 30개)"
          : "이미 바구니에 있어요";

    if (result === true) {
      track("basket_added", {
        depth: currentPath.length,
        basket_size: basket.items.length + 1,
      });
    }

    setBasketToast(message);

    window.setTimeout(() => {
      setBasketToast((current) =>
        current === message ? "" : current
      );
    }, 1800);
  }

  /*
   * 바구니 키워드 검색 추이 한 번에 검증 (PRO)
   */
  async function verifyBasket() {
    if (!isPro) {
      setBasketOpen(false);
      openPaywall(
        "basket_verify",
        "바구니에 담은 키워드의 검색 추이를 한 번에 검증하는 건 PRO 전용 기능이에요."
      );
      return;
    }

    const accessToken =
      auth.session?.access_token;

    if (!accessToken || basket.items.length === 0) {
      return;
    }

    setVerifying(true);
    setVerifyError("");

    try {
      const response = await fetch(
        `${supabaseUrl}/functions/v1/verify-keywords`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
            apikey: supabaseAnonKey,
          },
          body: JSON.stringify({
            keywords: basket.items
              .slice(0, 20)
              .map((item) => item.keyword),
          }),
        }
      );

      const data = await response.json();

      if (data?.usage) {
        auth.setUsage(data.usage);
      }

      if (!response.ok || !data?.ok) {
        throw new Error(
          data?.message ||
            data?.error ||
            "검증하지 못했습니다."
        );
      }

      const next: Record<string, KeywordVerdict> = {};

      for (const item of data.results ?? []) {
        next[item.keyword] = item;
      }

      setVerdicts(next);

      track("keywords_verified", {
        count: data.results?.length ?? 0,
      });
    } catch (err) {
      setVerifyError(
        err instanceof Error
          ? err.message
          : "검증하지 못했습니다."
      );
    } finally {
      setVerifying(false);
    }
  }

  /*
   * 이 주제로 콘텐츠 기획하기 (PRO 전용)
   */
  async function generateContent(
    interest: Interest
  ) {
    if (!isPro) {
      openPaywall(
        "content_generate",
        "블로그 목차와 릴스 30초 대본 그리고 메타 광고 카피 초안 생성은 PRO 전용 기능이에요."
      );
      return;
    }

    const accessToken =
      auth.session?.access_token;

    if (!accessToken) {
      return;
    }

    setContentView({
      interest,
      loading: true,
      error: "",
      content: null,
    });

    const evidence = (interest.articleIds ?? [])
      .map((id) =>
        articles.find((article) => article.id === id)
      )
      .filter((article): article is Article =>
        Boolean(article)
      )
      .map((article) => ({
        title: cleanText(article.title),
        description: cleanText(article.description),
      }));

    try {
      const response = await fetch(
        `${supabaseUrl}/functions/v1/generate-content`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
            apikey: supabaseAnonKey,
          },
          body: JSON.stringify({
            query: searchedQuery,
            keyword: interest.keyword,
            reason: interest.reason,
            searchKeywords: interest.searchKeywords,
            articles: evidence,
          }),
        }
      );

      const data = await response.json();

      if (data?.usage) {
        auth.setUsage(data.usage);
      }

      if (data?.error === "PRO_REQUIRED") {
        setContentView(null);
        openPaywall("content_generate", data.message);
        return;
      }

      if (!response.ok || !data?.ok) {
        throw new Error(
          data?.message ||
            data?.error ||
            "초안을 만들지 못했습니다."
        );
      }

      track("content_generated", {
        plan: auth.usage?.plan ?? "unknown",
      });

      setContentView({
        interest,
        loading: false,
        error: "",
        content: data.content,
      });
    } catch (err) {
      setContentView({
        interest,
        loading: false,
        error:
          err instanceof Error
            ? err.message
            : "초안을 만들지 못했습니다.",
        content: null,
      });
    }
  }

  /*
   * 관심 주제 등록 (주간 리포트 사전 등록)
   */
  async function registerWatchTopic() {
    const topic = searchedQuery.trim();

    if (!topic) {
      return;
    }

    if (auth.isAnonymous || !auth.user) {
      openLogin(
        "주간 트렌드 리포트는 로그인한 회원에게 보내드려요."
      );
      return;
    }

    setWatchState({
      status: "loading",
      message: "",
    });

    try {
      const count =
        await auth.registerWatchTopic(topic);

      track("watch_topic_registered", {
        topic_count: count,
      });

      setWatchState({
        status: "done",
        message: `‘${topic}’ 등록 완료. 주간 리포트 발송이 시작되면 매주 월요일 아침에 받아볼 수 있어요.`,
      });
    } catch (err) {
      setWatchState({
        status: "error",
        message:
          err instanceof Error &&
          /limit/i.test(err.message)
            ? "관심 주제는 최대 10개까지 등록할 수 있어요."
            : "등록하지 못했습니다. 잠시 후 다시 시도해 주세요.",
      });
    }
  }

  const categoryCounts = interests.reduce<
    Record<string, number>
  >((counts, interest) => {
    const category = interest.category || "기타";
    counts[category] = (counts[category] ?? 0) + 1;
    return counts;
  }, {});

  const matchesCategory = (interest: Interest) =>
    categoryFilter === ALL_CATEGORIES ||
    (interest.category || "기타") === categoryFilter;

  const unlockedInterests = interests.filter(
    (interest) => !interest.locked && matchesCategory(interest)
  );

  const lockedInterests = interests.filter(
    (interest) => interest.locked && matchesCategory(interest)
  );

  const focusTopic =
    currentPath.length
      ? currentPath[currentPath.length - 1]
      : searchedQuery;

  const drillLimit =
    isPro
      ? DRILL_DEPTH_LIMIT.pro
      : DRILL_DEPTH_LIMIT.free;

  const strongestLockedScore = Math.max(
    0,
    ...lockedInterests.map(
      (interest) => interest.signal?.score ?? 0
    )
  );

  return (
    <>
    <Header
      user={auth.user}
      isAnonymous={auth.isAnonymous}
      authReady={auth.authReady}
      usage={auth.usage}
      usageError={auth.usageError}
      authError={auth.authError}
      onLoginClick={() => {
        openLogin();
      }}
      onSubscribeClick={() => {
        openPaywall("header_subscribe");
      }}
      onBadgeClick={() => {
        if (
          auth.usage &&
          auth.usage.remaining <= 0
        ) {
          openUpgrade();
        } else if (
          auth.isAnonymous ||
          !auth.user
        ) {
          openLogin();
        } else {
          openPlans();
        }
      }}
      onLogout={() => {
        void auth.logout();
      }}
    />

    <main>

      <section className="hero">
        <p className="eyebrow">
          CONTENT RESEARCH AGENT
        </p>

        <h1>
          이미 알려진 이슈보다
          <br />
          다음 관심사를 먼저 찾습니다.
        </h1>

        <p className="description">
          관련 기사를 수집하고 HyperCLOVA X로
          롱테일 관심사를 추출한 뒤
          검색 관심도와 의미적 연관성을 함께 검증합니다.
        </p>

        {/* =========================
            검색
        ========================= */}

        <div className="search">
          <input
            type="text"
            value={query}
            placeholder="검색어를 입력하세요"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void analyze();
              }
            }}
          />

          <button
            type="button"
            disabled={loading}
            onClick={() => {
              void analyze();
            }}
          >
            {loading
              ? "분석 중..."
              : "분석 시작"}
          </button>
        </div>

        {/* =========================
            Workflow
        ========================= */}

        <div className="analysis-flow">
          {flowSteps.map(
            (step, index) => {
              const isCompleted =
                index < currentStep ||
                (!loading &&
                  Boolean(searchedQuery));

              const isCurrent =
                loading &&
                index === currentStep;

              return (
                <div
                  className="flow-item"
                  key={step}
                >
                  <div
                    className={[
                      "flow-step",
                      isCompleted
                        ? "completed"
                        : "",
                      isCurrent
                        ? "current"
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <span className="flow-dot">
                      {isCompleted
                        ? "✓"
                        : index + 1}
                    </span>

                    <span className="flow-label">
                      {step}
                    </span>
                  </div>

                  {index <
                    flowSteps.length -
                    1 && (
                      <div
                        className={[
                          "flow-line",
                          index <
                            currentStep
                            ? "completed"
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        <span />
                      </div>
                    )}
                </div>
              );
            }
          )}
        </div>

        {/* =========================
            Progress
        ========================= */}

        {loading && (
          <div
            className="analysis-progress"
            aria-live="polite"
          >
            <div className="progress-status">
              <div className="progress-live">
                <span className="live-dot" />

                LIVE ANALYSIS
              </div>

              <div className="progress-number">
                {Math.round(progress)}

                <span>%</span>
              </div>
            </div>

            <div className="download-track">
              <div
                className="download-fill"
                style={{
                  width: `${progress}%`,
                }}
              />
            </div>

            <div className="progress-message">
              <strong>
                {progressLabel}
              </strong>

              <span>
                TrendFlow가 데이터를 수집하고
                검증하고 있습니다.
              </span>
            </div>
          </div>
        )}
      </section>

      {/* =========================
          Error
      ========================= */}

      {error && (
        <section className="results">
          <div className="error">
            {error}
          </div>
        </section>
      )}

      {/* =========================
          Signal Result
      ========================= */}

      {interests.length > 0 && (
        <section className="signals">
          <div className="signals-head">
            <p className="eyebrow">
              DISCOVERED SIGNALS
            </p>

            {history.length > 1 && (
              <nav
                className="drill-path"
                aria-label="탐색 경로"
              >
                {[searchedQuery, ...currentPath].map(
                  (label, index, all) => (
                    <span
                      key={`${label}-${index}`}
                      className="drill-path-item"
                    >
                      {index < all.length - 1 ? (
                        <button
                          type="button"
                          onClick={() => {
                            goToLevel(index);
                          }}
                        >
                          {label}
                        </button>
                      ) : (
                        <b aria-current="page">
                          {label}
                        </b>
                      )}

                      {index < all.length - 1 && (
                        <span
                          className="drill-path-sep"
                          aria-hidden="true"
                        >
                          ›
                        </span>
                      )}
                    </span>
                  )
                )}
              </nav>
            )}

            <h2>
              {currentPath.length
                ? `‘${focusTopic}’ 안의 세부 관심사`
                : "지금 움직이고 있는 관심사"}
            </h2>

            <p>
              기사에서 추출한 관심사 후보를
              NAVER 검색 트렌드와 CLOVA
              Embedding 기반 의미 연관성으로
              다시 검증했습니다.
            </p>

            {articles.length > 0 &&
              articles.length < 8 && (
                <p className="few-articles">
                  관련 기사가 {articles.length}건뿐이라
                  결과가 불안정할 수 있어요. 경로에서 위
                  단계로 돌아가 다른 관심사를 파 보세요.
                </p>
              )}

            {Object.keys(categoryCounts).length > 1 && (
              <div
                className="category-filter"
                role="tablist"
                aria-label="관심사 범주"
              >
                {[
                  ALL_CATEGORIES,
                  ...Object.keys(categoryCounts),
                ].map((category) => (
                  <button
                    key={category}
                    type="button"
                    role="tab"
                    aria-selected={
                      categoryFilter === category
                    }
                    className={
                      categoryFilter === category
                        ? "category-chip is-selected"
                        : "category-chip"
                    }
                    onClick={() => {
                      setCategoryFilter(category);
                    }}
                  >
                    {category}
                    <span>
                      {category === ALL_CATEGORIES
                        ? interests.length
                        : categoryCounts[category]}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {searchedQuery && currentPath.length === 0 && (
              <div className="watch-topic">
                <button
                  type="button"
                  className="watch-topic-btn"
                  disabled={
                    watchState.status === "loading" ||
                    watchState.status === "done"
                  }
                  onClick={() => {
                    void registerWatchTopic();
                  }}
                >
                  <span aria-hidden="true">🔔</span>
                  {watchState.status === "done"
                    ? "주간 리포트 등록됨"
                    : `‘${searchedQuery}’ 주간 리포트 받기`}
                </button>

                {watchState.message && (
                  <small
                    className={
                      watchState.status === "error"
                        ? "watch-topic-msg is-error"
                        : "watch-topic-msg"
                    }
                  >
                    {watchState.message}
                  </small>
                )}
              </div>
            )}
          </div>

          <div className="signal-list">
            {unlockedInterests.map(
              (interest, index) => {
                const trendChange =
                  interest.trend
                    ?.change ?? 0;

                const articleCount =
                  interest.articleCount ??
                  interest.articleIds
                    ?.length ??
                  0;

                const semanticScore =
                  similarityPercent(
                    interest.semantic
                      ?.score
                  );

                const topicSimilarity =
                  similarityPercent(
                    interest.semantic
                      ?.topicSimilarity
                  );

                const evidenceSimilarity =
                  similarityPercent(
                    interest.semantic
                      ?.evidenceSimilarity
                  );

                const signalScore =
                  interest.signal
                    ?.score ?? 0;

                const evidenceArticles =
                  (interest.articleIds ?? [])
                    .map((id) =>
                      articles.find(
                        (article) => article.id === id
                      )
                    )
                    .filter(
                      (article): article is Article =>
                        Boolean(article)
                    );

                const rank =
                  interests.indexOf(interest) + 1 ||
                  index + 1;

                const inBasket = basket.has(
                  interest.keyword
                );

                return (
                  <div
                    className="signal"
                    key={`${interest.keyword}-${index}`}
                  >
                    <div className="signal-rank">
                      {String(
                        rank
                      ).padStart(
                        2,
                        "0"
                      )}
                    </div>

                    <div className="signal-main">
                      <div className="signal-title-row">
                        <h3>
                          {
                            interest.keyword
                          }
                        </h3>

                        <span className="signal-score">
                          {
                            signalScore
                          }
                        </span>
                      </div>

                      <div className="signal-tags">
                        {interest.category && (
                          <span className="signal-category">
                            {interest.category}
                          </span>
                        )}

                        {getSignalTags(interest).map(
                          (tag) => (
                            <span
                              key={tag.label}
                              className={`signal-tag is-${tag.tone}`}
                              title={`${tag.hint} (TrendFlow 내부 기준)`}
                            >
                              {tag.label}
                            </span>
                          )
                        )}
                      </div>

                      <p>
                        {
                          interest.reason
                        }
                      </p>

                      {interest.searchKeywords &&
                        interest
                          .searchKeywords
                          .length >
                        0 && (
                          <div className="keyword-group">
                            {interest.searchKeywords.map(
                              (
                                keyword
                              ) => (
                                <button
                                  type="button"
                                  key={
                                    keyword
                                  }
                                  className={
                                    basket.has(keyword)
                                      ? "keyword-chip is-added"
                                      : "keyword-chip"
                                  }
                                  title="롱테일 바구니에 담기"
                                  onClick={() => {
                                    addToBasket(keyword);
                                  }}
                                >
                                  {basket.has(keyword)
                                    ? "✓ "
                                    : "+ "}
                                  {
                                    keyword
                                  }
                                </button>
                              )
                            )}
                          </div>
                        )}
                    </div>

                    <div className="signal-data">

                      {/* SIGNAL SCORE */}

                      <div className="metric-card">
                        <div className="metric-heading">
                          <span>Signal Score</span>

                          <div className="metric-info">
                            <button
                              type="button"
                              className="info-button"
                              aria-label="Signal Score 설명"
                            >
                              i
                            </button>

                            <div className="metric-tooltip">
                              <strong>Signal Score</strong>

                              <p>
                                발견된 관심사의 우선순위를 비교하기 위해
                                TrendFlow가 만든 내부 지표입니다.
                              </p>

                              <div className="tooltip-formula">
                                의미 연관성 55%
                                <br />
                                검색 관심도 30%
                                <br />
                                근거 기사 15%
                              </div>

                              <small>
                                절대적인 트렌드 예측 확률은 아닙니다.
                              </small>
                            </div>
                          </div>
                        </div>

                        <strong className="metric-value">
                          {signalScore}
                        </strong>
                      </div>


                      {/* 관심도 변화 */}

                      <div className="metric-card">
                        <div className="metric-heading">
                          <span>관심도 변화</span>

                          <div className="metric-info">
                            <button
                              type="button"
                              className="info-button"
                              aria-label="관심도 변화 설명"
                            >
                              i
                            </button>

                            <div className="metric-tooltip">
                              <strong>관심도 변화</strong>

                              <p>
                                NAVER 검색 트렌드의 최근 구간 평균과
                                이전 구간 평균의 차이입니다.
                              </p>

                              <small>
                                실제 검색 횟수가 아니라 상대적 검색 관심도
                                변화입니다.
                              </small>
                            </div>
                          </div>
                        </div>

                        <strong
                          className={[
                            "metric-value",
                            trendChange > 0
                              ? "up"
                              : trendChange < 0
                                ? "down"
                                : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          {trendChange > 0 ? "+" : ""}
                          {trendChange.toFixed(1)}p
                        </strong>
                      </div>


                      {/* 의미 연관성 */}

                      <div className="metric-card">
                        <div className="metric-heading">
                          <span>의미 연관성</span>

                          <div className="metric-info">
                            <button
                              type="button"
                              className="info-button"
                              aria-label="의미 연관성 설명"
                            >
                              i
                            </button>

                            <div className="metric-tooltip">
                              <strong>의미 연관성</strong>

                              <p>
                                CLOVA Embedding으로 텍스트를 벡터화한 뒤
                                코사인 유사도를 이용해 계산한 의미적
                                연관성입니다.
                              </p>

                              <div className="tooltip-formula">
                                입력 주제 ↔ 관심사
                                <br />
                                관심사 ↔ 근거 기사
                              </div>

                              <small>
                                값이 높을수록 기사 맥락과 입력 주제에
                                의미적으로 가까운 후보입니다.
                              </small>
                            </div>
                          </div>
                        </div>

                        <strong className="metric-value">
                          {semanticScore}%
                        </strong>
                      </div>


                      {/* 근거 기사 → 드로어 */}

                      <button
                        type="button"
                        className="metric-card evidence-card evidence-open"
                        onClick={() => {
                          track("evidence_opened", {
                            count: evidenceArticles.length,
                          });

                          setEvidenceView({
                            keyword: interest.keyword,
                            articles: evidenceArticles,
                          });
                        }}
                      >
                        <div className="metric-heading">
                          <span>근거 기사</span>
                          <span className="evidence-open-label">
                            원문 보기 →
                          </span>
                        </div>

                        <strong className="metric-value">
                          {articleCount}건
                        </strong>
                      </button>

                    </div>

                    <div className="semantic-detail">
                      <span>
                        주제 연관성{" "}
                        {
                          topicSimilarity
                        }
                        %
                      </span>

                      <span>
                        기사 근거 연관성{" "}
                        {
                          evidenceSimilarity
                        }
                        %
                      </span>
                    </div>

                    <div className="signal-actions">
                      <button
                        type="button"
                        className="drill-btn"
                        disabled={loading}
                        onClick={() => {
                          drillInto(interest);
                        }}
                      >
                        🔍 더 파고들기
                        {currentPath.length + 1 > drillLimit && (
                          <span className="pro-chip">
                            PRO
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        className={
                          inBasket
                            ? "basket-add-btn is-added"
                            : "basket-add-btn"
                        }
                        onClick={() => {
                          addToBasket(interest.keyword);
                        }}
                      >
                        {inBasket ? "✓ 담김" : "＋ 담기"}
                      </button>

                      <button
                        type="button"
                        className="content-btn"
                        onClick={() => {
                          void generateContent(interest);
                        }}
                      >
                        ✍️ 이 주제로 콘텐츠 기획하기
                        {!isPro && (
                          <span className="pro-chip">
                            PRO
                          </span>
                        )}
                      </button>

                      <span className="signal-actions-hint">
                        블로그 목차 / 릴스 30초 대본 / 광고 카피 3종
                      </span>
                    </div>
                  </div>
                );
              }
            )}

            {/* =========================
                잠금 카드 (블러 페이월)
            ========================= */}

            {lockedInterests.length > 0 && (
              <div className="locked-group">
                {lockedInterests.map((interest, index) => {
                  const rank =
                    interest.rank ??
                    unlockedInterests.length + index + 1;

                  return (
                    <div
                      className="signal is-locked"
                      key={`locked-${rank}`}
                      aria-hidden="true"
                    >
                      <div className="signal-rank">
                        {String(rank).padStart(2, "0")}
                      </div>

                      <div className="signal-main">
                        <div className="signal-title-row">
                          <h3 className="locked-blur">
                            숨겨진 롱테일 관심사
                          </h3>

                          <span className="signal-score">
                            {interest.signal?.score ?? 0}
                          </span>
                        </div>

                        <div className="signal-tags">
                          {interest.category && (
                            <span className="signal-category">
                              {interest.category}
                            </span>
                          )}

                          {getSignalTags(interest)
                            .slice(0, 2)
                            .map((tag) => (
                              <span
                                key={tag.label}
                                className={`signal-tag is-${tag.tone}`}
                              >
                                {tag.label}
                              </span>
                            ))}
                        </div>

                        <p className="locked-blur">
                          기사 흐름에서 반복적으로 등장한 맥락을 바탕으로 선정한 관심사입니다. 검색어 묶음과 근거 기사를 함께 확인할 수 있어요.
                        </p>

                        <div className="keyword-group locked-blur">
                          <span>검색어 후보</span>
                          <span>연관 키워드</span>
                          <span>롱테일 검색어</span>
                        </div>
                      </div>

                      <div className="signal-data locked-blur">
                        <div className="metric-card">
                          <div className="metric-heading">
                            <span>관심도 변화</span>
                          </div>
                          <strong className="metric-value">+0.0p</strong>
                        </div>
                        <div className="metric-card">
                          <div className="metric-heading">
                            <span>근거 기사</span>
                          </div>
                          <strong className="metric-value">
                            {interest.articleCount ?? 0}건
                          </strong>
                        </div>
                      </div>
                    </div>
                  );
                })}

                <div className="paywall-cta">
                  <div className="paywall-lock" aria-hidden="true">
                    <svg width="22" height="22" viewBox="0 0 24 24">
                      <path
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        d="M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13z"
                      />
                    </svg>
                  </div>

                  <strong>
                    숨겨진 롱테일 관심사 {lockedInterests.length}개
                  </strong>

                  <p>
                    {strongestLockedScore > 0
                      ? `이 중 가장 높은 Signal Score는 ${strongestLockedScore}점이에요.`
                      : "나머지 관심사와 근거 기사를 확인해 보세요."}
                  </p>

                  {isPro ? (
                    <button
                      type="button"
                      className="paywall-btn"
                      onClick={() => {
                        setQuery(searchedQuery);
                        void analyze(undefined, searchedQuery);
                      }}
                    >
                      PRO 체험 중이에요. 다시 분석해서 전체 보기 (1회 사용)
                    </button>
                  ) : (
                  <button
                    type="button"
                    className="paywall-btn"
                    onClick={() => {
                      openPaywall(
                        "locked_card",
                        `이번 분석에서 숨겨진 관심사 ${lockedInterests.length}개를 포함해 모든 신호를 전부 볼 수 있어요.`
                      );
                    }}
                  >
                    {canOfferTrial
                      ? isGuest
                        ? `가입하고 ${PRO_TRIAL_HOURS}시간 무료로 전체 보기`
                        : `PRO ${PRO_TRIAL_HOURS}시간 무료 체험으로 전체 보기`
                      : `월 ${PRO_MONTHLY_PRICE.toLocaleString("ko-KR")}원으로 숨겨진 관심사 전체 보기`}
                  </button>
                  )}

                  {canOfferTrial && (
                    <p className="tf-paywall-trial">
                      카드 등록 없이 시작하고 끝나면 자동으로 무료 플랜이 돼요
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* =========================
          Articles
      ========================= */}

      {articles.length > 0 && (
        <section className="results">
          <div className="result-head">
            <div>
              <p className="eyebrow">
                SOURCE ARTICLES
              </p>

              <h2>
                “
                {searchedQuery ||
                  query}
                ” 관련 기사
              </h2>
            </div>

            <strong>
              {articles.length}개 기사 수집
            </strong>
          </div>

          <div className="articles">
            {articles.map(
              (article, index) => {
                const url =
                  article.originallink ||
                  article.link;

                return (
                  <article
                    key={
                      article.id ??
                      `${article.title}-${index}`
                    }
                  >
                    <div className="number">
                      {String(
                        index + 1
                      ).padStart(
                        2,
                        "0"
                      )}
                    </div>

                    <div>
                      <h3>
                        {cleanText(
                          article.title
                        )}
                      </h3>

                      <p>
                        {cleanText(
                          article.description
                        )}
                      </p>

                      <small>
                        {formatDate(
                          article.pubDate
                        )}
                      </small>
                    </div>

                    {url && (
                      <a
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        기사 보기 ↗
                      </a>
                    )}
                  </article>
                );
              }
            )}
          </div>
        </section>
      )}
    </main>

    <LoginModal
      open={loginOpen}
      onClose={() => {
        setLoginOpen(false);
      }}
      onLogin={auth.login}
      reason={loginReason}
      error={auth.authError}
    />

    {(basket.items.length > 0 || interests.length > 0) && (
      <div className="basket-bar">
        {basketToast && (
          <span
            className="basket-toast"
            role="status"
          >
            {basketToast}
          </span>
        )}

        <button
          type="button"
          className="basket-open-btn"
          onClick={() => {
            setBasketOpen(true);
          }}
        >
          🧺 롱테일 바구니
          <b>{basket.items.length}</b>
        </button>
      </div>
    )}

    {trialNotice && (
      <div
        className="tf-global-toast"
        role="status"
      >
        {trialNotice}
      </div>
    )}

    <BasketDrawer
      open={basketOpen}
      onClose={() => {
        setBasketOpen(false);
      }}
      items={basket.items}
      isPro={isPro}
      verifying={verifying}
      verifyError={verifyError}
      verdicts={verdicts}
      onRemove={basket.remove}
      onClear={() => {
        basket.clear();
        setVerdicts({});
      }}
      onVerify={() => {
        void verifyBasket();
      }}
    />

    <EvidenceDrawer
      open={Boolean(evidenceView)}
      onClose={() => {
        setEvidenceView(null);
      }}
      keyword={evidenceView?.keyword ?? ""}
      articles={evidenceView?.articles ?? []}
    />

    <ContentDrawer
      open={Boolean(contentView)}
      onClose={() => {
        setContentView(null);
      }}
      keyword={contentView?.interest.keyword ?? ""}
      loading={contentView?.loading ?? false}
      error={contentView?.error ?? ""}
      content={contentView?.content ?? null}
      onRetry={() => {
        if (contentView) {
          void generateContent(contentView.interest);
        }
      }}
    />

    <PlanModal
      open={planOpen}
      onClose={() => {
        setPlanOpen(false);
      }}
      plan={auth.usage?.plan ?? null}
      isAnonymous={
        auth.isAnonymous || !auth.user
      }
      userEmail={auth.user?.email ?? null}
      source={planSource}
      reason={planReason}
      trialAvailable={Boolean(
        auth.usage?.trialAvailable
      )}
      trialUntil={auth.usage?.trialUntil ?? null}
      onStartTrial={() => startTrial(planSource ?? "plan_modal")}
      onRequireLoginForTrial={() => {
        markPendingTrial();
        openLogin(
          `가입하면 PRO 기능을 ${PRO_TRIAL_HOURS}시간 동안 무료로 체험할 수 있어요. 로그인이 끝나면 체험이 바로 시작됩니다.`
        );
      }}
      onRequireLogin={() => {
        openLogin(
          "얼리버드 사전 신청은 로그인한 회원만 할 수 있어요. 오늘 쓴 분석 횟수는 그대로 이어집니다."
        );
      }}
      onJoinWaitlist={auth.joinWaitlist}
    />
    </>
  );
}

const rootElement =
  document.getElementById("root");

if (!rootElement) {
  throw new Error(
    "root element를 찾을 수 없습니다."
  );
}

createRoot(rootElement).render(
  <App />
);