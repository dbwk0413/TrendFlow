import { createClient } from "@supabase/supabase-js";

function normalizeEnvValue(
  value: unknown,
  variableName: string
) {
  let normalized = String(value ?? "");
  const prefix = `${variableName}=`;

  normalized = normalized.trim();

  if (normalized.startsWith(prefix)) {
    normalized = normalized.slice(prefix.length);
  }

  if (
    (normalized.startsWith('"') &&
      normalized.endsWith('"')) ||
    (normalized.startsWith("'") &&
      normalized.endsWith("'"))
  ) {
    normalized = normalized.slice(1, -1);
  }

  return normalized
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
    .trim();
}

export const supabaseUrl = normalizeEnvValue(
  import.meta.env.VITE_SUPABASE_URL,
  "VITE_SUPABASE_URL"
).replace(/\/+$/, "");

export const supabaseAnonKey = normalizeEnvValue(
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  "VITE_SUPABASE_ANON_KEY"
);

if (!supabaseUrl) {
  throw new Error(
    "VITE_SUPABASE_URL 환경변수가 없습니다."
  );
}

if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl)) {
  throw new Error(
    "VITE_SUPABASE_URL 형식이 올바르지 않습니다."
  );
}

if (!supabaseAnonKey) {
  throw new Error(
    "VITE_SUPABASE_ANON_KEY 환경변수가 없습니다. (Supabase > Project Settings > API의 anon/publishable key)"
  );
}

/*
 * 소셜 로그인에서 돌아왔을 때 URL에 담긴 오류.
 * Supabase 클라이언트가 URL을 처리하기 전에 먼저 읽어 둡니다.
 * 예: 익명 계정에 이미 다른 사용자와 연결된 카카오 계정을 연결하려 한 경우
 */
function readOAuthErrorFromUrl() {
  if (typeof window === "undefined") {
    return null;
  }

  const search = new URLSearchParams(
    window.location.search
  );

  const hash = new URLSearchParams(
    window.location.hash.replace(/^#/, "")
  );

  const code =
    search.get("error_code") ??
    hash.get("error_code") ??
    "";

  const description =
    search.get("error_description") ??
    hash.get("error_description") ??
    "";

  const error =
    search.get("error") ??
    hash.get("error") ??
    "";

  if (!code && !description && !error) {
    return null;
  }

  return {
    code,
    description: description.replace(/\+/g, " "),
  };
}

export const initialOAuthError =
  readOAuthErrorFromUrl();

export const supabase = createClient(
  supabaseUrl,
  supabaseAnonKey,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);
