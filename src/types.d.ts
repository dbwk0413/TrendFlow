/*
 * analyze-trend 응답 타입 (전역)
 */

type Article = {
  id?: number;
  title?: string;
  description?: string;
  link?: string;
  originallink?: string;
  pubDate?: string;
};

type Interest = {
  keyword: string;
  /* PRO가 아니면 서버가 내용을 비워서 보내는 잠금 카드 */
  locked?: boolean;
  rank?: number;
  /* 대상 | 상황 | 문제 | 해결·도구 | 기타 */
  category?: string;
  reason?: string;
  searchKeywords?: string[];
  articleIds?: number[];
  articleCount?: number;
  trend?: {
    change?: number;
    previousAverage?: number;
    recentAverage?: number;
  };
  semantic?: {
    score?: number;
    topicSimilarity?: number;
    evidenceSimilarity?: number;
  };
  signal?: {
    score?: number;
  };
};

type AnalyzeResponse = {
  ok: boolean;
  error?: string;
  message?: string;
  query?: string;
  articles?: Article[];
  interests?: Interest[];
  usage?: import("./usageConfig").UsageStatus;
  path?: string[];
  focus?: string;
  paywall?: {
    lockedCount: number;
    freeVisible: number;
  };
};
