/*
 * 이벤트 측정 (GA4 + Meta Pixel)
 *
 * 환경변수(Vercel)에 ID를 넣으면 자동으로 켜집니다. 비어 있으면 아무것도 보내지 않습니다.
 *   VITE_GA4_ID          예: G-XXXXXXXXXX
 *   VITE_META_PIXEL_ID   예: 123456789012345
 *
 * 퍼널 핵심 이벤트
 *   search_executed      분석 시작 (활성화)            → Meta 표준 이벤트 Search
 *   paywall_clicked      잠금 카드·PRO 기능 클릭 (결제 의향) → Meta 맞춤 이벤트 PaywallClicked
 *   subscribe_completed  사전 신청 완료 (최종 전환)      → Meta 표준 이벤트 Lead
 *                        (실제 결제 연동 후에는 Subscribe로 바꾸세요)
 *
 * 개인정보 보호를 위해 사용자가 입력한 검색어 원문은 보내지 않습니다.
 * (검색어 통계는 서버의 자체 수집 기록 tf_events 에서 봅니다)
 *
 * 배포자 본인 방문 제외
 *   #admin 대시보드에서 켜면 이 브라우저는 GA4와 Meta로 아무것도 보내지 않습니다.
 */

type GtagFn = (...args: unknown[]) => void;

type FbqFn = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue?: unknown[];
  push?: unknown;
  loaded?: boolean;
  version?: string;
};

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: GtagFn;
    fbq?: FbqFn;
    _fbq?: FbqFn;
  }
}

export type AnalyticsEvent =
  | "search_executed"
  | "limit_reached"
  | "paywall_clicked"
  | "subscribe_completed"
  | "login_started"
  | "evidence_opened"
  | "content_generated"
  | "watch_topic_registered"
  | "drill_down"
  | "basket_added"
  | "keywords_verified"
  | "landing_cta_clicked"
  | "section_viewed"
  | "sample_interacted"
  | "alert_subscribed"
  | "combo_word_added"
  | "trend_compared"
  | "combo_basket_copied"
  | "combo_basket_removed"
  | "tab_viewed"
  | "lab_opened"
  | "source_downloaded"
  | "classic_search_started"
  | "classic_analysis_completed"
  | "classic_analysis_failed"
  | "classic_interest_clicked"
  | "classic_article_clicked";

type EventParams = Record<
  string,
  string | number | boolean | undefined
>;

const GA4_ID = String(
  import.meta.env.VITE_GA4_ID ?? ""
).trim();

const META_PIXEL_ID = String(
  import.meta.env.VITE_META_PIXEL_ID ?? ""
).trim();

const META_STANDARD_EVENTS: Partial<
  Record<AnalyticsEvent, string>
> = {
  search_executed: "Search",
  classic_search_started: "Search",
  subscribe_completed: "Lead",
  alert_subscribed: "Lead",
};

let initialized = false;

export const EXCLUDE_ME_KEY = "trendflow:exclude-me";

export function isExcludedBrowser() {
  try {
    return localStorage.getItem(EXCLUDE_ME_KEY) === "1";
  } catch {
    return false;
  }
}

export function setExcludedBrowser(excluded: boolean) {
  try {
    if (excluded) localStorage.setItem(EXCLUDE_ME_KEY, "1");
    else localStorage.removeItem(EXCLUDE_ME_KEY);
  } catch {
    /* 저장 못 하면 무시 */
  }
}

function loadScript(src: string) {
  const script = document.createElement("script");
  script.async = true;
  script.src = src;
  document.head.appendChild(script);
}

function toMetaCustomName(name: string) {
  return name
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

export function initAnalytics() {
  if (initialized || typeof window === "undefined" || isExcludedBrowser()) {
    return;
  }

  initialized = true;

  if (GA4_ID) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer?.push(arguments);
    };
    window.gtag("js", new Date());
    window.gtag("config", GA4_ID);
    loadScript(
      `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA4_ID)}`
    );
  }

  if (META_PIXEL_ID && !window.fbq) {
    const fbq: FbqFn = function (...args: unknown[]) {
      if (fbq.callMethod) {
        fbq.callMethod(...args);
      } else {
        fbq.queue?.push(args);
      }
    };

    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    fbq.queue = [];

    window.fbq = fbq;
    window._fbq = fbq;

    loadScript("https://connect.facebook.net/en_US/fbevents.js");

    window.fbq("init", META_PIXEL_ID);
    window.fbq("track", "PageView");
  }
}

export function track(
  name: AnalyticsEvent,
  params: EventParams = {}
) {
  if (import.meta.env.DEV) {
    console.info("[analytics]", name, params);
  }

  window.gtag?.("event", name, params);

  if (window.fbq) {
    const standard = META_STANDARD_EVENTS[name];

    if (standard) {
      window.fbq("track", standard, params);
    } else {
      window.fbq(
        "trackCustom",
        toMetaCustomName(name),
        params
      );
    }
  }
}
