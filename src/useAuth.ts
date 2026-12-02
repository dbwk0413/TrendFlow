import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Session } from "@supabase/supabase-js";
import {
  initialOAuthError,
  supabase,
} from "./supabaseClient";
import type {
  OAuthProviderName,
  UsageStatus,
} from "./usageConfig";

/*
 * 익명 → 소셜 계정 연결을 시도한 공급자.
 * 연결이 "이미 다른 사용자에게 연결된 계정"으로 실패하면
 * 돌아온 뒤 같은 공급자로 일반 로그인을 이어서 진행합니다.
 */
const PENDING_LINK_KEY = "trendflow:pending-link-provider";

function getRedirectUrl() {
  return (
    window.location.origin +
    window.location.pathname
  );
}

function clearAuthParamsFromUrl() {
  const url = new URL(window.location.href);

  [
    "error",
    "error_code",
    "error_description",
    "code",
  ].forEach((key) => {
    url.searchParams.delete(key);
  });

  if (/error/.test(url.hash)) {
    url.hash = "";
  }

  window.history.replaceState(
    {},
    document.title,
    url.toString()
  );
}

function isIdentityAlreadyLinked(error: {
  code: string;
  description: string;
}) {
  return (
    error.code === "identity_already_exists" ||
    /already.*(linked|exists)/i.test(
      error.description
    )
  );
}

export function useAuth() {
  const [session, setSession] =
    useState<Session | null>(null);

  const [authReady, setAuthReady] =
    useState(false);

  const [authError, setAuthError] =
    useState("");

  const [usage, setUsageState] =
    useState<UsageStatus | null>(null);

  /*
   * 분석 응답의 usage에는 체험 정보가 없으므로
   * 기존 체험 정보는 유지하면서 숫자만 갱신
   */
  const setUsage = useCallback(
    (next: UsageStatus | null) => {
      setUsageState((previous) =>
        next && previous
          ? { ...previous, ...next }
          : next
      );
    },
    []
  );

  const [usageError, setUsageError] =
    useState("");

  const anonymousSignIn =
    useRef<Promise<void> | null>(null);

  const user = session?.user ?? null;

  const isAnonymous = Boolean(
    user?.is_anonymous
  );

  /*
   * 세션이 없으면 익명 세션을 만든다 (동시 호출 방지)
   */
  const ensureAnonymousSession =
    useCallback(async () => {
      if (anonymousSignIn.current) {
        return anonymousSignIn.current;
      }

      anonymousSignIn.current = (async () => {
        const { error } =
          await supabase.auth.signInAnonymously();

        if (error) {
          console.error(error);

          /*
           * 원인을 화면에서 바로 알 수 있게 Supabase 오류 문구를 함께 표시
           * 예) Anonymous sign-ins are disabled / Invalid API key / captcha ...
           */
          setAuthError(
            `비회원 세션을 만들지 못했습니다. (${error.message})`
          );
        }
      })().finally(() => {
        anonymousSignIn.current = null;
      });

      return anonymousSignIn.current;
    }, []);

  /*
   * 세션 구독 + 소셜 로그인 복귀 처리
   */
  useEffect(() => {
    const pendingProvider =
      window.sessionStorage.getItem(
        PENDING_LINK_KEY
      ) as OAuthProviderName | null;

    window.sessionStorage.removeItem(
      PENDING_LINK_KEY
    );

    if (initialOAuthError) {
      clearAuthParamsFromUrl();

      if (
        pendingProvider &&
        isIdentityAlreadyLinked(
          initialOAuthError
        )
      ) {
        /*
         * 기존 회원: 익명 계정 연결 대신 일반 로그인.
         * 비회원으로 쓴 오늘 횟수는 합산하지 않습니다.
         */
        void supabase.auth.signInWithOAuth({
          provider: pendingProvider,
          options: {
            redirectTo: getRedirectUrl(),
          },
        });

        return;
      }

      setAuthError(
        "로그인을 완료하지 못했습니다. 다시 시도해 주세요."
      );
    }

    const { data } =
      supabase.auth.onAuthStateChange(
        (event, nextSession) => {
          setSession(nextSession);

          /*
           * 콜백 안에서 Supabase 함수를 바로 await하면
           * 교착될 수 있어 다음 틱으로 미룹니다.
           */
          if (
            event === "INITIAL_SESSION"
          ) {
            setAuthReady(true);

            if (!nextSession) {
              window.setTimeout(() => {
                void ensureAnonymousSession();
              }, 0);
            }
          }

          if (event === "SIGNED_OUT") {
            setUsage(null);

            window.setTimeout(() => {
              void ensureAnonymousSession();
            }, 0);
          }
        }
      );

    return () => {
      data.subscription.unsubscribe();
    };
  }, [ensureAnonymousSession]);

  /*
   * 헤더 배지용 오늘 사용량
   */
  const refreshUsage =
    useCallback(async () => {
      const { data, error } =
        await supabase.rpc(
          "get_usage_status"
        );

      if (error) {
        console.error(error);

        setUsageError(
          "사용량을 불러오지 못했습니다."
        );

        return;
      }

      const row = Array.isArray(data)
        ? data[0]
        : data;

      if (!row) {
        return;
      }

      setUsageError("");

      setUsageState({
        used: row.used,
        limit: row.usage_limit,
        remaining: row.remaining,
        plan: row.plan,
        trialUntil: row.trial_until ?? null,
        trialAvailable: Boolean(row.trial_available),
      });
    }, []);

  const usageKey = user
    ? `${user.id}:${isAnonymous ? "anon" : "member"}`
    : "";

  useEffect(() => {
    if (!usageKey) {
      return;
    }

    void refreshUsage();
  }, [usageKey, refreshUsage]);

  /*
   * 로그인
   * - 비회원(익명): 익명 계정에 소셜 계정을 연결 → user id 유지
   * - 연결이 불가능하면 일반 로그인
   */
  const login = useCallback(
    async (provider: OAuthProviderName) => {
      setAuthError("");

      const redirectTo =
        getRedirectUrl();

      if (isAnonymous) {
        window.sessionStorage.setItem(
          PENDING_LINK_KEY,
          provider
        );

        const { error } =
          await supabase.auth.linkIdentity({
            provider,
            options: { redirectTo },
          });

        if (!error) {
          return;
        }

        console.warn(
          "linkIdentity 실패, 일반 로그인으로 전환:",
          error.message
        );

        window.sessionStorage.removeItem(
          PENDING_LINK_KEY
        );
      }

      const { error } =
        await supabase.auth.signInWithOAuth({
          provider,
          options: { redirectTo },
        });

      if (error) {
        setAuthError(
          "로그인 창을 열지 못했습니다. 잠시 후 다시 시도해 주세요."
        );

        throw error;
      }
    },
    [isAnonymous]
  );

  const logout =
    useCallback(async () => {
      await supabase.auth.signOut();
    }, []);

  const joinWaitlist = useCallback(
    async (survey: {
      role?: string;
      feature?: string;
      contactEmail?: string;
    } = {}) => {
      const { error } =
        await supabase.rpc(
          "join_waitlist",
          {
            p_role: survey.role ?? null,
            p_feature: survey.feature ?? null,
            p_contact_email:
              survey.contactEmail ?? null,
          }
        );

      if (error) {
        throw new Error(error.message);
      }
    },
    []
  );

  /*
   * 회원 PRO 체험 시작 (계정당 1회)
   */
  const startTrial = useCallback(async () => {
    const { data, error } = await supabase.rpc(
      "start_pro_trial",
      { p_source: "signup" }
    );

    if (error) {
      throw new Error(error.message);
    }

    await refreshUsage();

    return String(data ?? "");
  }, [refreshUsage]);

  /*
   * 관심 주제 등록 (주간 리포트 사전 등록). 등록된 주제 수를 반환
   */
  const registerWatchTopic = useCallback(
    async (topic: string) => {
      const { data, error } =
        await supabase.rpc(
          "register_watch_topic",
          { p_topic: topic }
        );

      if (error) {
        throw new Error(error.message);
      }

      return Number(data ?? 0);
    },
    []
  );

  return {
    session,
    user,
    isAnonymous,
    authReady,
    authError,
    usage,
    usageError,
    setUsage,
    refreshUsage,
    login,
    logout,
    joinWaitlist,
    registerWatchTopic,
    startTrial,
  };
}
