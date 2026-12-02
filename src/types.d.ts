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
};
