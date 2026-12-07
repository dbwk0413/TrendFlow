import { useEffect, useState } from "react";
import { track } from "./analytics";
import { ComboBuilder } from "./ComboBuilder";
import { SampleDemo } from "./AiSample";
import {
  fetchProviderStatus,
  useAccount,
  type Provider,
  type ProviderStatus,
} from "./useAccount";
import { getInAppBrowserName } from "./inAppBrowser";

type Tab = "build" | "ai";

const TAB_LABEL: Record<Tab, string> = {
  build: "키워드 조합",
  ai: "AI 추출 예시",
};

/*
 * LAB 전용: 키워드 조합 랜딩
 * 기본 주소에서는 실행되지 않고 #lab/combo에서만 열립니다.
 * 탭 주소: hashBase가 있으면 {hashBase} / {hashBase}/ai, 없으면 #build / #ai
 */
function tabHash(tab: Tab, hashBase: string) {
  if (!hashBase) return tab === "ai" ? "#ai" : "#build";
  return tab === "ai" ? `${hashBase}/ai` : hashBase;
}

function readTab(): Tab {
  const hash = window.location.hash;
  return hash === "#ai" || hash.endsWith("/ai") ? "ai" : "build";
}

/* 로고: 머리는 높고 꼬리는 길게 이어지는 롱테일 곡선 */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      className="tf-logo-mark"
    >
      <rect width="32" height="32" rx="9" fill="currentColor" />
      <path
        d="M7.5 7.5C9.2 17.5 12.5 22.5 25 23.5"
        fill="none"
        stroke="#fff"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="25" cy="23.5" r="2.4" fill="#fff" />
    </svg>
  );
}

function LoginSheet({
  onClose,
  onLogin,
}: {
  onClose: () => void;
  onLogin: (provider: Provider) => Promise<void>;
}) {
  const [status, setStatus] = useState<ProviderStatus>(null);
  const [busy, setBusy] = useState<Provider | null>(null);
  const [error, setError] = useState("");
  const inApp = getInAppBrowserName();

  useEffect(() => {
    void fetchProviderStatus().then(setStatus);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function start(provider: Provider) {
    setBusy(provider);
    setError("");
    track("login_started", { provider, source: "basket" });

    try {
      await onLogin(provider);
    } catch {
      setBusy(null);
      setError("로그인 화면으로 이동하지 못했어요. 잠시 후 다시 시도해 주세요.");
    }
  }

  const providers: Array<{ id: Provider; label: string; name: string }> = [
    { id: "google", label: "Google로 계속하기", name: "Google" },
    { id: "kakao", label: "카카오로 계속하기", name: "카카오" },
  ];

  return (
    <div
      className="tf-dialog-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="tf-dialog tfl-login"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tfl-login-title"
      >
        <button type="button" className="tf-dialog-x" aria-label="닫기" onClick={onClose}>
          ×
        </button>
        <LogoMark size={36} />
        <h3 id="tfl-login-title">바구니를 계정에 저장하세요</h3>
        <p>
          로그인하면 담아 둔 롱테일 키워드가 어느 기기에서나 그대로 남아
          있어요. 검색 추이 비교는 로그인 없이도 쓸 수 있어요.
        </p>

        <div className="tfl-login-buttons">
          {providers.map((provider) => {
            const blockedInApp = provider.id === "google" && Boolean(inApp);
            const enabled = Boolean(status?.[provider.id]) && !blockedInApp;
            return (
              <button
                key={provider.id}
                type="button"
                className={`tfl-login-${provider.id}`}
                disabled={!enabled || Boolean(busy)}
                onClick={() => void start(provider.id)}
              >
                {busy === provider.id
                  ? "이동하는 중"
                  : enabled
                    ? provider.label
                    : `${provider.name} 로그인 준비 중`}
              </button>
            );
          })}
        </div>

        {inApp && (
          <p className="tfl-login-note">
            {inApp} 앱 안에서는 Google 로그인이 막혀 있어요. 오른쪽 위 메뉴에서
            외부 브라우저로 열어 주세요.
          </p>
        )}

        {error && (
          <p className="tfl-login-note is-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

export function Landing({ hashBase = "" }: { hashBase?: string } = {}) {
  const account = useAccount();
  const [tab, setTab] = useState<Tab>(readTab);
  const [loginOpen, setLoginOpen] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const onHash = () => {
      const hash = window.location.hash;
      if (hash === tabHash("ai", hashBase) || hash === tabHash("build", hashBase)) {
        setTab(readTab());
      }
    };
    const onScroll = () => setShowTop(window.scrollY > 640);
    window.addEventListener("hashchange", onHash);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("scroll", onScroll);
    };
  }, [hashBase]);

  function reducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function openTab(next: Tab, source: string) {
    setTab(next);
    history.replaceState(null, "", tabHash(next, hashBase));
    track("tab_viewed", { tab: next, source });
    document.getElementById("tool")?.scrollIntoView({
      behavior: reducedMotion() ? "auto" : "smooth",
      block: "start",
    });
  }

  return (
    <div className="tf">
      <header className="tf-gnb">
        <div className="tf-gnb-inner">
          <a
            className="tf-brand"
            href="#top"
            onClick={(event) => {
              event.preventDefault();
              window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
            }}
          >
            <LogoMark />
            <span>TrendFlow</span>
          </a>

          <nav className="tf-tabs" aria-label="기능">
            {(Object.keys(TAB_LABEL) as Tab[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-current={tab === key ? "page" : undefined}
                className={tab === key ? "is-on" : ""}
                onClick={() => openTab(key, "gnb")}
              >
                {TAB_LABEL[key]}
              </button>
            ))}
          </nav>

          <div className="tf-account">
            {account.isLoggedIn ? (
              <div className="tf-account-menu">
                <button
                  type="button"
                  className="tfl-avatar"
                  aria-label="내 계정"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen(!menuOpen)}
                >
                  {account.displayName.slice(0, 1)}
                </button>
                {menuOpen && (
                  <div className="tf-menu" role="menu">
                    <strong>{account.displayName}</strong>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        void account.logout();
                      }}
                    >
                      로그아웃
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                className="tfl-login-btn"
                onClick={() => setLoginOpen(true)}
              >
                로그인
              </button>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="tf-hero" id="top">
          <div className="tf-hero-art" aria-hidden="true">
            <span className="tf-hero-word">long tail</span>
            <svg viewBox="0 0 1200 300" preserveAspectRatio="none">
              <path d="M30 20 C 120 230, 300 262, 1170 276" />
            </svg>
          </div>

          <div className="tf-hero-copy">
            <h1>
              뜨기 전에
              <br />
              먼저 찾는 키워드
            </h1>
            <div className="tf-hero-side">
              <p className="tf-lead">
                씨앗 키워드에 수식어를 붙여 롱테일을 만들고 네이버 검색 추이로
                바로 확인하세요.
              </p>
              <div className="tf-hero-actions">
                <button
                  type="button"
                  className="tfl-btn is-primary"
                  onClick={() => openTab("build", "hero")}
                >
                  키워드 조합 시작
                </button>
                <button
                  type="button"
                  className="tfl-btn"
                  onClick={() => openTab("ai", "hero")}
                >
                  AI 추출 예시 보기
                </button>
              </div>
              <p className="tf-hero-note">
                검색 추이는 실제 네이버 데이터랩 값이고 AI 추출 탭은 예시
                화면이에요.
              </p>
            </div>
          </div>
        </section>

        <section className="tf-tool" id="tool" aria-label={TAB_LABEL[tab]}>
          {tab === "build" ? (
            <>
              <header className="tf-tool-head">
                <h2>키워드 조합</h2>
                <p>
                  필터에서 수식어를 고르면 조합이 자동으로 만들어져요. 최대 5개를
                  골라 최근 12주 검색 추이를 비교하세요.
                </p>
              </header>
              <ComboBuilder
                isLoggedIn={account.isLoggedIn}
                onRequestLogin={() => setLoginOpen(true)}
              />
              <p className="tf-basis">
                판정 근거: 네이버 데이터랩 검색어 트렌드 최근 12주 주간값이며 한
                번에 비교한 키워드 중 가장 높은 주를 100으로 둔 상대값입니다.
                최근 6주 평균이 이전 6주보다 15% 이상 높으면 상승 / 15% 이상
                낮으면 하락 / 값이 잡히지 않으면 검색 신호 약함으로 표시합니다.
              </p>
            </>
          ) : (
            <>
              <header className="tf-tool-head">
                <h2>AI 추출 예시</h2>
                <p>
                  뉴스 기사에서 AI가 롱테일 관심사를 뽑아 범주별로 정리하는
                  화면이에요. 범주를 누르거나 더 파고들기를 눌러 보세요.
                </p>
              </header>
              <SampleDemo />
            </>
          )}
        </section>
      </main>

      <footer className="tf-footer">
        <div className="tf-footer-brand">
          <LogoMark size={22} />
          <span>TrendFlow</span>
        </div>
        <p>
          검색 추이 비교 횟수를 제한하기 위해 접속 IP를 원래 값으로 되돌릴 수
          없는 형태로 바꿔 하루 동안만 쓰고 이틀 뒤 지웁니다.
        </p>
        <p>© 2026 손유진</p>
      </footer>

      {showTop && (
        <button
          type="button"
          className="tf-top"
          aria-label="맨 위로"
          onClick={() =>
            window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" })
          }
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" />
          </svg>
        </button>
      )}

      {loginOpen && (
        <LoginSheet onClose={() => setLoginOpen(false)} onLogin={account.login} />
      )}
    </div>
  );
}
