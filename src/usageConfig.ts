/*
 * 하루 분석 한도 (화면 표시용)
 *
 * 실제 차단은 서버(Edge Function + DB 함수 public.usage_limit)가 합니다.
 * 값을 바꿀 때는 supabase/migrations의 usage_limit() 함수도 함께 바꿔 주세요.
 */
export const USAGE_LIMITS = {
  anonymous: 3,
  free: 5,
  trial: 20, // PRO 체험 중 하루 한도
  pro: 100, // 공정사용 상한. 화면에는 숫자로 노출하지 않음
} as const;

/* 회원 PRO 체험 시간 (DB 함수 start_pro_trial과 맞출 것) */
export const PRO_TRIAL_HOURS = 24;

export const PRO_MONTHLY_PRICE = 4700;

/*
 * 더 파고들기 최대 단계 (표시용. 실제 제한은 analyze-trend의 DRILL_DEPTH_LIMIT)
 */
export const DRILL_DEPTH_LIMIT = {
  free: 1,
  pro: 3,
} as const;

export type UsagePlan =
  | "anonymous"
  | "free"
  | "trial"
  | "pro";

export type UsageStatus = {
  used: number;
  limit: number;
  remaining: number;
  plan: UsagePlan;
  /* PRO 체험 종료 시각 (체험 중일 때만) */
  trialUntil?: string | null;
  /* 아직 체험을 쓰지 않은 회원인지 */
  trialAvailable?: boolean;
};

/* PRO 기능을 쓸 수 있는 상태인지 (PRO 또는 체험 중) */
export function isProPlan(plan?: UsagePlan | null) {
  return plan === "pro" || plan === "trial";
}

export type OAuthProviderName =
  | "kakao"
  | "google";
