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

/*
 * Supabase 프로젝트 주소와 공개(Publishable) 키
 *
 * 이 두 값은 브라우저에 공개되도록 만들어진 값이라 코드에 넣어도 안전합니다.
 * (데이터 보호는 DB의 RLS 규칙과 서버 함수가 담당)
 * Vercel 환경변수 값이 틀려 로그인이 막히던 문제를 없애기 위해 코드에 고정했습니다.
 * 환경변수를 다시 쓰고 싶으면 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY를
 * 설정하고 USE_ENV_OVERRIDE를 true로 바꾸세요.
 *
 * ⚠️ secret / service_role 키는 절대 여기에 넣지 마세요.
 */
const DEFAULT_SUPABASE_URL =
  "https://hywvovjymjbwaafupoqf.supabase.co";

const DEFAULT_SUPABASE_PUBLISHABLE_KEY =
  "sb_publishable_dwAIXV9-xzvw9-ty_uRWug_ijHOY2By";

const USE_ENV_OVERRIDE = false;

const envUrl = normalizeEnvValue(
  import.meta.env.VITE_SUPABASE_URL,
  "VITE_SUPABASE_URL"
).replace(/\/+$/, "");

const envKey = normalizeEnvValue(
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  "VITE_SUPABASE_ANON_KEY"
);

export const supabaseUrl =
  USE_ENV_OVERRIDE && envUrl
    ? envUrl
    : DEFAULT_SUPABASE_URL;

export const supabaseAnonKey =
  USE_ENV_OVERRIDE && envKey
    ? envKey
    : DEFAULT_SUPABASE_PUBLISHABLE_KEY;

if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl)) {
  throw new Error(
    "Supabase 주소 형식이 올바르지 않습니다."
  );
}

if (/service_role|sb_secret_/i.test(supabaseAnonKey)) {
  throw new Error(
    "비밀 키(secret/service_role)가 프론트 코드에 들어 있습니다. Publishable 키로 바꾸세요."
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
