import {
  useEffect,
  useRef,
  useState,
} from "react";
import type { User } from "@supabase/supabase-js";
import {
  PRO_MONTHLY_PRICE,
  USAGE_LIMITS,
  type UsageStatus,
} from "../usageConfig";

type HeaderProps = {
  user: User | null;
  isAnonymous: boolean;
  authReady: boolean;
  usage: UsageStatus | null;
  usageError: string;
  authError?: string;
  onLoginClick: () => void;
  onSubscribeClick: () => void;
  onBadgeClick: () => void;
  onLogout: () => void;
};

function getDisplayName(user: User) {
  const meta = user.user_metadata ?? {};

  return (
    meta.full_name ||
    meta.name ||
    meta.nickname ||
    meta.preferred_username ||
    user.email ||
    "회원"
  );
}

function getAvatarUrl(user: User) {
  const meta = user.user_metadata ?? {};

  return (
    meta.avatar_url ||
    meta.picture ||
    ""
  );
}

function UsageBadge({
  usage,
  usageError,
  isAnonymous,
  onClick,
}: {
  usage: UsageStatus | null;
  usageError: string;
  isAnonymous: boolean;
  onClick: () => void;
}) {
  if (!usage) {
    return (
      <span
        className="tf-usage is-loading"
        title={usageError || undefined}
      >
        <span className="tf-usage-dot" />
        <span className="tf-usage-full">
          {usageError
            ? "횟수 확인 불가"
            : "횟수 확인 중"}
        </span>
        <span className="tf-usage-short">
          ···
        </span>
      </span>
    );
  }

  if (usage.plan === "trial") {
    const hoursLeft = getTrialHoursLeft(
      usage.trialUntil
    );

    return (
      <button
        type="button"
        className="tf-usage is-pro is-trial"
        aria-describedby="tf-usage-tip"
        onClick={onClick}
      >
        <span className="tf-usage-full">
          PRO 체험 · {hoursLeft}시간 남음
        </span>
        <span className="tf-usage-short">
          체험 {hoursLeft}h
        </span>

        <span
          id="tf-usage-tip"
          role="tooltip"
          className="tf-usage-tip"
        >
          PRO 기능을 모두 쓸 수 있어요
          <br />
          오늘 {usage.remaining}/{usage.limit}회 남음
          {usage.trialUntil && (
            <>
              <br />
              {formatTrialEnd(usage.trialUntil)}에 종료
            </>
          )}
        </span>
      </button>
    );
  }

  if (usage.plan === "pro") {
    return (
      <button
        type="button"
        className="tf-usage is-pro"
        aria-describedby="tf-usage-tip"
        onClick={onClick}
      >
        PRO

        <span
          id="tf-usage-tip"
          role="tooltip"
          className="tf-usage-tip"
        >
          오늘 {usage.used}회 분석했어요
          <br />
          매일 자정(한국시간)에 초기화돼요
        </span>
      </button>
    );
  }

  const ratio =
    usage.limit > 0
      ? usage.remaining / usage.limit
      : 0;

  const tone =
    usage.remaining <= 0
      ? "is-empty"
      : ratio <= 0.5
        ? "is-warn"
        : "is-ok";

  return (
    <button
      type="button"
      className={`tf-usage ${tone}`}
      aria-describedby="tf-usage-tip"
      aria-label={`오늘 남은 분석 ${usage.remaining}회, 하루 ${usage.limit}회`}
      onClick={onClick}
    >
      <span className="tf-usage-dot" />

      <span className="tf-usage-full">
        {usage.remaining <= 0 ? (
          "오늘 횟수 소진"
        ) : (
          <>
            오늘{" "}
            <b
              key={usage.remaining}
              className="tf-usage-num"
            >
              {usage.remaining}
            </b>
            /{usage.limit}회 남음
          </>
        )}
      </span>

      <span className="tf-usage-short">
        <b
          key={`s-${usage.remaining}`}
          className="tf-usage-num"
        >
          {usage.remaining}
        </b>
        /{usage.limit}
      </span>

      <span
        id="tf-usage-tip"
        role="tooltip"
        className="tf-usage-tip"
      >
        {usage.remaining <= 0
          ? "오늘 분석 횟수를 모두 사용했어요."
          : `오늘 ${usage.used}회 사용 · ${usage.remaining}회 남음`}
        <br />
        매일 자정(한국시간)에 초기화돼요
        <br />
        {isAnonymous
          ? `로그인하면 하루 ${USAGE_LIMITS.free}회`
          : "PRO는 더 넉넉하게 분석할 수 있어요"}
      </span>
    </button>
  );
}

function ProfileMenu({
  user,
  plan,
  onPlanClick,
  onLogout,
}: {
  user: User;
  plan: UsageStatus["plan"] | undefined;
  onPlanClick: () => void;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const name = getDisplayName(user);
  const avatarUrl = getAvatarUrl(user);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(
      event: MouseEvent
    ) {
      if (
        menuRef.current &&
        !menuRef.current.contains(
          event.target as Node
        )
      ) {
        setOpen(false);
      }
    }

    function handleKeyDown(
      event: KeyboardEvent
    ) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener(
      "mousedown",
      handlePointerDown
    );

    document.addEventListener(
      "keydown",
      handleKeyDown
    );

    return () => {
      document.removeEventListener(
        "mousedown",
        handlePointerDown
      );

      document.removeEventListener(
        "keydown",
        handleKeyDown
      );
    };
  }, [open]);

  return (
    <div
      className="tf-profile"
      ref={menuRef}
    >
      <button
        type="button"
        className="tf-avatar"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${name} 계정 메뉴`}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt=""
            referrerPolicy="no-referrer"
          />
        ) : (
          <span>
            {name.slice(0, 1).toUpperCase()}
          </span>
        )}
      </button>

      {open && (
        <div
          className="tf-profile-menu"
          role="menu"
        >
          <div className="tf-profile-head">
            <strong>{name}</strong>

            {user.email && (
              <small>{user.email}</small>
            )}

            <span className="tf-plan-chip">
              {plan === "pro"
                ? "PRO"
                : plan === "trial"
                  ? "PRO 체험 중"
                  : "무료 플랜"}
            </span>
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onPlanClick();
            }}
          >
            요금제 보기
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
          >
            로그아웃
          </button>
        </div>
      )}
    </div>
  );
}

/* 체험 남은 시간 (올림, 최소 0) */
function getTrialHoursLeft(
  trialUntil?: string | null
) {
  if (!trialUntil) {
    return 0;
  }

  const ms =
    new Date(trialUntil).getTime() - Date.now();

  return Math.max(0, Math.ceil(ms / 3_600_000));
}

function formatTrialEnd(trialUntil: string) {
  return new Date(trialUntil).toLocaleString(
    "ko-KR",
    {
      timeZone: "Asia/Seoul",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }
  );
}

export function Header({
  user,
  isAnonymous,
  authReady,
  usage,
  usageError,
  authError = "",
  onLoginClick,
  onSubscribeClick,
  onBadgeClick,
  onLogout,
}: HeaderProps) {
  const isMember =
    Boolean(user) && !isAnonymous;

  const isPro = usage?.plan === "pro";

  return (
    <header className="gnb">
      <div className="gnb-inner">
        <div className="gnb-brand">
          <strong>TrendFlow</strong>

          <span>
            SonYujin Trend Flow Project
          </span>
        </div>

        <div className="gnb-actions">
          {authReady && (
            <UsageBadge
              usage={usage}
              usageError={authError || usageError}
              isAnonymous={!isMember}
              onClick={onBadgeClick}
            />
          )}

          {isMember && user ? (
            <ProfileMenu
              user={user}
              plan={usage?.plan}
              onPlanClick={onSubscribeClick}
              onLogout={onLogout}
            />
          ) : (
            <button
              type="button"
              className="tf-btn tf-btn-secondary tf-login-btn"
              aria-label="로그인"
              onClick={onLoginClick}
            >
              <svg
                className="tf-login-icon"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0"
                />
              </svg>

              <span className="tf-login-text">
                로그인
              </span>
            </button>
          )}

          {/* PRO 회원은 배지가 PRO로 표시되므로 구독 버튼을 숨김 (체험 중에는 전환 유도를 위해 노출) */}
          {!isPro && (
            <button
              type="button"
              className="tf-btn tf-btn-primary"
              onClick={onSubscribeClick}
            >
              <span className="tf-sub-long">
                월 {PRO_MONTHLY_PRICE.toLocaleString("ko-KR")}원
                구독하기
              </span>
              <span className="tf-sub-short">
                구독하기
              </span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
