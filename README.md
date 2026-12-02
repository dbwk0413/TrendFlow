# TrendFlow

## VS Code에서 시작
1. 이 폴더를 VS Code에서 엽니다.
2. `.env.example`을 복사해 `.env`를 만들고 Supabase URL과 anon key를 입력합니다.
3. 터미널에서 `npm install`
4. `npm run dev`

## Supabase 백엔드
`supabase/functions/analyze-trend/index.ts`가 NAVER News · Search Trend, CLOVA, Embedding을 호출합니다.
NAVER Client ID/Secret, CLOVA API Key는 프론트 `.env`가 아니라 Supabase Edge Function Secrets에 저장해야 합니다.

## 로그인 · 구독 · 사용 횟수

| 상태 | 하루 분석 한도 | 헤더 표시 |
|---|---|---|
| 비회원 (익명 세션) | 3회 | `오늘 n/3회 남음` · 로그인 · 구독하기 |
| 무료 회원 (카카오/구글) | 5회 | `오늘 n/5회 남음` · 프로필 · 구독하기 |
| PRO | 100회 (공정사용 상한, 화면 비노출) | `PRO` · 프로필 |

- 1회 = `analyze-trend` 분석 요청 1번. 분석이 실패하거나 기사가 0건이면 차감하지 않습니다.
- 매일 00:00 (한국시간) 초기화.
- 차단은 서버(`analyze-trend` + DB 함수)에서 합니다. 한도 값의 기준은
  `supabase/migrations/20261202000000_auth_usage.sql`의 `usage_limit()` 함수이고,
  `src/usageConfig.ts`는 화면 표시용이므로 바꿀 때 둘 다 수정합니다.
- 비회원은 Supabase 익명 로그인으로 식별합니다. 소셜 로그인 시 익명 계정에 소셜 계정을 연결(linkIdentity)하므로
  오늘 사용한 횟수가 그대로 이어집니다. 이미 가입된 소셜 계정이면 일반 로그인으로 전환되고, 비회원 때 쓴 횟수는 합산하지 않습니다.
- 구독하기는 아직 결제 없이 **출시 알림 신청(waitlist)** 까지만 동작합니다. 결제 연동 위치는 `TODO(payment)`로 표시되어 있습니다.

### 배포 순서 (중요)
GitHub `main`에 푸시하면 Vercel은 **프론트만** 다시 배포합니다. DB와 Edge Function은 따로 반영해야 하며, 아래 순서를 지켜 주세요.

1. **DB 마이그레이션 적용**
   - Supabase 대시보드 > SQL Editor에 `supabase/migrations/20261202000000_auth_usage.sql` 전체를 붙여넣고 Run
   - 또는 CLI: `supabase link --project-ref <프로젝트 ref>` 후 `supabase db push`
2. **Edge Function 배포**: `supabase functions deploy analyze-trend`
3. **Vercel 환경변수 확인**: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (둘 다 필요)
4. **프론트 배포**: GitHub에 푸시 → Vercel 자동 배포

> 1~2를 하지 않고 3~4만 배포하면 분석 요청이 실패합니다.

### Supabase 대시보드 설정
- Authentication > Sign In / Providers
  - **Anonymous sign-ins** 켜기
  - **Manual linking (Allow manual linking)** 켜기
  - **Kakao**, **Google** 프로바이더 켜고 Client ID/Secret 입력
- Authentication > URL Configuration > Redirect URLs
  - `https://trend-flow-674f.vercel.app/**`
  - `http://localhost:5173/**`
  - (Vercel 미리보기 배포를 쓰려면) `https://*-yuja3.vercel.app/**`
- 권장: Authentication > Attack Protection에서 CAPTCHA(Cloudflare Turnstile) 켜기 — 익명 계정 대량 생성 방지

### 카카오 / 구글 콘솔 설정
- 카카오 디벨로퍼스: 카카오 로그인 활성화, Client Secret 생성·활성화,
  Redirect URI에 `https://<프로젝트 ref>.supabase.co/auth/v1/callback` 등록,
  동의항목에서 닉네임·프로필 사진·카카오계정(이메일) 설정
  (Supabase가 이메일 동의항목을 요청하므로, 이메일 항목을 쓰려면 비즈 앱 전환이 필요할 수 있습니다)
- Google Cloud Console: OAuth 클라이언트(웹) 생성, 승인된 리디렉션 URI에 위 Supabase callback URL 등록

### 테스트용
특정 계정을 PRO로 바꾸기 (SQL Editor):

```sql
select public.set_user_plan('<user uuid>', 'pro');
-- 되돌리기
select public.set_user_plan('<user uuid>', 'free');
```

오늘 사용량 초기화:

```sql
delete from public.usage_daily where usage_date = public.kst_today();
```
