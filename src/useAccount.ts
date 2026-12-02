import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  supabase,
  supabaseAnonKey,
  supabaseUrl,
} from "./supabaseClient";

/*
 * 랜딩용 로그인 상태
 *
 * 이전 분석 화면에서 만들어진 비회원(익명) 세션은 로그인으로 보지 않습니다.
 * 로그인은 롱테일 바구니를 계정에 저장할 때만 필요합니다.
 */

export type Provider = "google" | "kakao";

export type ProviderStatus = Record<Provider, boolean> | null;

let providerCache: ProviderStatus = null;

export async function fetchProviderStatus(): Promise<ProviderStatus> {
  if (providerCache) return providerCache;

  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: supabaseAnonKey },
    });

    if (!response.ok) return null;

    const data = await response.json();

    providerCache = {
      google: Boolean(data?.external?.google),
      kakao: Boolean(data?.external?.kakao),
    };

    return providerCache;
  } catch {
    return null;
  }
}

function isMember(session: Session | null) {
  return Boolean(session?.user && !session.user.is_anonymous);
}

export function getDisplayName(session: Session | null) {
  const meta = session?.user?.user_metadata ?? {};
  return (
    meta.full_name ||
    meta.name ||
    meta.nickname ||
    session?.user?.email?.split("@")[0] ||
    "회원"
  );
}

export function useAccount() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(isMember(data.session) ? data.session : null);
      setReady(true);
    });

    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(isMember(next) ? next : null);
      setReady(true);
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const login = useCallback(async (provider: Provider) => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: `${window.location.origin}/#build`,
      },
    });

    if (error) throw error;
  }, []);

  const logout = useCallback(async () => {
    await supabase.auth.signOut();
    setSession(null);
  }, []);

  return {
    ready,
    session,
    isLoggedIn: Boolean(session),
    displayName: getDisplayName(session),
    login,
    logout,
  };
}
