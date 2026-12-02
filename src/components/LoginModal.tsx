import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import {
  PRO_TRIAL_HOURS,
  USAGE_LIMITS,
  type OAuthProviderName,
} from "../usageConfig";
import {
  getChromeIntentUrl,
  getInAppBrowserName,
  isAndroid,
} from "../inAppBrowser";
import { track } from "../analytics";
import {
  supabaseAnonKey,
  supabaseUrl,
} from "../supabaseClient";

const inAppBrowserName =
  getInAppBrowserName();

type LoginModalProps = {
  open: boolean;
  onClose: () => void;
  onLogin: (
    provider: OAuthProviderName
  ) => Promise<void>;
  reason?: string;
  error?: string;
};

function KakaoSymbol() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path
        fill="#000000"
        d="M12 3C6.48 3 2 6.58 2 11c0 2.83 1.88 5.32 4.71 6.73l-.96 3.5c-.08.3.26.54.52.37l4.17-2.77c.51.06 1.03.1 1.56.1 5.52 0 10-3.58 10-8s-4.48-8-10-8z"
      />
    </svg>
  );
}

function GoogleSymbol() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 48 48"
      aria-hidden="true"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/*
 * Supabase에서 켜 둔 소셜 로그인만 버튼을 활성화.
 * 꺼진 공급자를 누르면 "provider is not enabled" 오류 화면으로 가기 때문.
 */
type ProviderStatus = Record<OAuthProviderName, boolean> | null;

let providerStatusCache: ProviderStatus = null;

async function fetchProviderStatus(): Promise<ProviderStatus> {
  if (providerStatusCache) {
    return providerStatusCache;
  }

  try {
    const response = await fetch(
      `${supabaseUrl}/auth/v1/settings`,
      { headers: { apikey: supabaseAnonKey } }
    );

    if (!response.ok) {
      return null;
    }

    const data = await response.json();

    providerStatusCache = {
      kakao: Boolean(data?.external?.kakao),
      google: Boolean(data?.external?.google),
    };

    return providerStatusCache;
  } catch {
    return null;
  }
}

export function LoginModal({
  open,
  onClose,
  onLogin,
  reason,
  error,
}: LoginModalProps) {
  const [busyProvider, setBusyProvider] =
    useState<OAuthProviderName | null>(null);

  const [providers, setProviders] =
    useState<ProviderStatus>(providerStatusCache);

  useEffect(() => {
    if (!open) {
      return;
    }

    void fetchProviderStatus().then(setProviders);
  }, [open]);

  /* 설정을 못 읽으면(null) 막지 않고 시도하게 둠 */
  const kakaoEnabled = providers?.kakao ?? true;
  const googleEnabled = providers?.google ?? true;
  const noProviderReady =
    providers !== null && !providers.kakao && !providers.google;

  async function handleLogin(
    provider: OAuthProviderName
  ) {
    if (busyProvider) {
      return;
    }

    if (
      (provider === "kakao" && !kakaoEnabled) ||
      (provider === "google" && !googleEnabled)
    ) {
      return;
    }

    setBusyProvider(provider);

    track("login_started", {
      provider,
      in_app: inAppBrowserName ?? "none",
    });

    try {
      await onLogin(provider);
    } catch {
      setBusyProvider(null);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        setBusyProvider(null);
        onClose();
      }}
      labelledBy="tf-login-title"
    >
      <p className="eyebrow">
        TRENDFLOW 시작하기
      </p>

      <h2
        id="tf-login-title"
        className="tf-modal-title"
      >
        로그인하고 하루 {USAGE_LIMITS.free}회
        분석하세요
      </h2>

      <p className="tf-modal-desc">
        {reason ??
          `비회원은 하루 ${USAGE_LIMITS.anonymous}회, 로그인하면 하루 ${USAGE_LIMITS.free}회까지 롱테일 관심사를 분석할 수 있어요.`}
        <br />
        오늘 사용한 횟수는 로그인 후에도
        그대로 이어집니다.
      </p>

      <p className="tf-login-trial">
        🎁 가입하면 PRO {PRO_TRIAL_HOURS}시간 무료 체험
        (숨겨진 관심사 전체 · 콘텐츠 초안)
      </p>

      <div className="tf-login-buttons">
        <button
          type="button"
          className="tf-login-kakao"
          disabled={Boolean(busyProvider) || !kakaoEnabled}
          onClick={() => {
            void handleLogin("kakao");
          }}
        >
          <KakaoSymbol />

          <span>
            {!kakaoEnabled
              ? "카카오 로그인 (준비 중)"
              : busyProvider === "kakao"
                ? "카카오로 이동 중..."
                : "카카오 로그인"}
          </span>
        </button>

        {/* 인앱 브라우저에서는 Google이 로그인을 차단하므로 숨김 */}
        {!inAppBrowserName && (
          <button
            type="button"
            className="tf-login-google"
            disabled={Boolean(busyProvider) || !googleEnabled}
            onClick={() => {
              void handleLogin("google");
            }}
          >
            <GoogleSymbol />

            <span>
              {!googleEnabled
                ? "Google 로그인 (준비 중)"
                : busyProvider === "google"
                  ? "Google로 이동 중..."
                  : "Google 계정으로 로그인"}
            </span>
          </button>
        )}
      </div>

      {inAppBrowserName && (
        <div className="tf-inapp-note">
          <strong>
            {inAppBrowserName} 앱 안에서는 Google
            로그인을 쓸 수 없어요
          </strong>

          <p>
            카카오 로그인을 이용하거나, 화면
            오른쪽 위 메뉴(··· 또는 ⋮)에서
            ‘외부 브라우저로 열기’를 눌러 주세요.
          </p>

          {isAndroid() && (
            <a
              className="tf-inapp-open"
              href={getChromeIntentUrl()}
            >
              Chrome에서 열기 ↗
            </a>
          )}
        </div>
      )}

      {noProviderReady && (
        <p className="tf-modal-desc">
          로그인 기능을 준비하고 있어요. 그동안
          비회원으로 하루{" "}
          {USAGE_LIMITS.anonymous}회 분석할 수
          있어요.
        </p>
      )}

      {error && (
        <p
          className="tf-modal-error"
          role="alert"
        >
          {error}
        </p>
      )}

      <p className="tf-modal-legal">
        로그인하면 TrendFlow의{" "}
        <a href="#">이용약관</a>과{" "}
        <a href="#">개인정보처리방침</a>에
        동의하게 됩니다.
      </p>
    </Modal>
  );
}
