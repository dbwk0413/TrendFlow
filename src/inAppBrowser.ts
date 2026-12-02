/*
 * 인스타그램·페이스북·카카오톡 등 앱 내부 브라우저 감지
 *
 * Google은 앱 내장 브라우저(WebView)에서의 Google 로그인을 막기 때문에
 * (403 disallowed_useragent) 인앱 브라우저에서는 Google 버튼을 숨기고
 * 카카오 로그인 또는 외부 브라우저 열기를 안내합니다.
 */

const IN_APP_PATTERNS: Array<[RegExp, string]> = [
  [/Instagram/i, "인스타그램"],
  [/FBAN|FBAV|FB_IAB|FBIOS/i, "페이스북"],
  [/KAKAOTALK/i, "카카오톡"],
  [/NAVER\(inapp|NAVER\//i, "네이버"],
  [/Line\//i, "라인"],
  [/Threads/i, "스레드"],
];

export function getInAppBrowserName(
  userAgent = typeof navigator === "undefined"
    ? ""
    : navigator.userAgent
) {
  for (const [pattern, name] of IN_APP_PATTERNS) {
    if (pattern.test(userAgent)) {
      return name;
    }
  }

  return null;
}

export function isAndroid(
  userAgent = typeof navigator === "undefined"
    ? ""
    : navigator.userAgent
) {
  return /Android/i.test(userAgent);
}

/*
 * 안드로이드: 크롬으로 현재 페이지 열기 (intent 스킴)
 */
export function getChromeIntentUrl() {
  const { host, pathname, search } = window.location;

  return `intent://${host}${pathname}${search}#Intent;scheme=https;package=com.android.chrome;end`;
}
