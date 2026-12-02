/*
 * 하루 분석 한도 (화면 표시용)
 *
 * 실제 차단은 서버(Edge Function + DB 함수 public.usage_limit)가 합니다.
 * 값을 바꿀 때는 supabase/migrations의 usage_limit() 함수도 함께 바꿔 주세요.
 */
export const USAGE_LIMITS = {
  anonymous: 3,
  free: 5,
  pro: 100, // 공정사용 상한. 화면에는 숫자로 노출하지 않음
} as const;

export const PRO_MONTHLY_PRICE = 1900;

export type UsagePlan =
  | "anonymous"
  | "free"
  | "pro";

export type UsageStatus = {
  used: number;
  limit: number;
  remaining: number;
  plan: UsagePlan;
};

export type OAuthProviderName =
  | "kakao"
  | "google";
