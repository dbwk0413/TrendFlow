/*
 * 화면 모드
 *  - 기본 주소: 첫 버전 (classic)
 *  - 주소 끝 #lab: 이후 추가한 기능 모음 (lab)
 *  - 주소 끝 #admin: 배포자 전용 리포트 대시보드 (admin)
 *
 * 소셜 로그인은 돌아올 때 주소의 # 부분을 토큰으로 덮어쓰므로
 * 로그인 직전에 돌아갈 랩 화면을 sessionStorage에 적어 둡니다.
 */

export type AppMode = "classic" | "lab" | "admin";

export const LAB_RETURN_KEY = "trendflow:return-lab";

/* 배포자 전용 리포트 대시보드 */
export function isAdminHash(hash = window.location.hash) {
  return hash === "#admin";
}

export function isLabHash(hash = window.location.hash) {
  return hash === "#lab" || hash.startsWith("#lab/");
}

function hasAuthParams() {
  const { hash, search } = window.location;
  return (
    /access_token=|refresh_token=|error=|error_description=/.test(hash) ||
    /[?&](code|error|error_description)=/.test(search)
  );
}

export function readLabReturn(): string | null {
  try {
    return sessionStorage.getItem(LAB_RETURN_KEY);
  } catch {
    return null;
  }
}

export function rememberLabReturn() {
  if (!isLabHash()) return;
  try {
    sessionStorage.setItem(LAB_RETURN_KEY, window.location.hash);
  } catch {
    /* 저장 못 하면 로그인 뒤 첫 화면으로 돌아감 */
  }
}

export function clearLabReturn() {
  try {
    sessionStorage.removeItem(LAB_RETURN_KEY);
  } catch {
    /* 무시 */
  }
}

export function resolveMode(): AppMode {
  if (isAdminHash()) return "admin";
  if (isLabHash()) return "lab";
  if (readLabReturn() && hasAuthParams()) return "lab";
  return "classic";
}
