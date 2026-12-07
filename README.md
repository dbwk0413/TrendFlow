# TrendFlow

## 지금 상태: 첫 버전 화면 + `#lab` 추가 버전

| 주소 | 보이는 화면 | 코드 |
|---|---|---|
| `/` | 첫 버전(2026-09-17 커밋 `6c690ca`) 분석 화면 | `src/classic/` + `analyze-classic` 함수 |
| `/#lab` | 추가 버전 탭 1: 분석 앱 확장판 (로그인 구독 바구니 콘텐츠 기획) | `src/AnalysisApp.tsx` + `analyze-trend` `generate-content` `verify-keywords` |
| `/#lab/combo` | 추가 버전 탭 2: 키워드 조합 랜딩 | `src/Landing.tsx` `src/ComboBuilder.tsx` + `compare-trends` |

- 첫 버전 이후 추가한 코드는 지우지 않고 그대로 두었습니다. `#lab`을 붙였을 때만 불러옵니다(`src/main.tsx` `src/labMode.ts`)
- `#lab` 상단의 "전체 소스 다운로드"는 빌드 때 만든 `dist/downloads/trendflow-source.zip`을 내려받습니다(`scripts/make-source-zip.mjs`). `.env` 계열 node_modules dist .git은 넣지 않습니다
- 로그인으로 다녀오면 주소가 바뀌므로 lab 위치를 sessionStorage `trendflow:return-lab`에 저장했다가 돌아옵니다

### 스위치

| 스위치 | 위치 | 기본값 | 효과 |
|---|---|---|---|
| `CLASSIC_ANALYSIS_ENABLED` | Supabase Secrets | 없음 (켜짐) | `false`면 첫 버전 분석이 503 `ANALYSIS_PAUSED` |
| `CLASSIC_IP_DAILY` / `CLASSIC_GLOBAL_DAILY` | Supabase Secrets | 5 / 100 | 첫 버전 분석 하루 한도 (접속자당 / 전체) |
| `ANALYSIS_ENABLED` | Supabase Secrets | 없음 (꺼짐) | `true`면 lab 분석 앱 확장판의 세 함수가 동작 |
| `TREND_COMPARE_ENABLED` | Supabase Secrets | 없음 (켜짐) | `false`면 키워드 조합 비교가 503 |

### 첫 버전 보호 장치 (`analyze-classic`)

- 로그인 없이 호출합니다. 접속 IP는 소금을 친 SHA-256 해시로만 저장합니다
- `consume_public_quota` RPC(마이그레이션 6)로 하루 횟수를 셉니다. 분석 실패나 기사 0건이면 `refund_public_quota`로 돌려줍니다
- 분석 로직 본문은 첫 버전 `analyze-trend`와 같습니다

### 주의

- 첫 버전은 네이버 뉴스 검색 결과를 HyperCLOVA X에 넣어 분석합니다. 검색 API 특약(2026년 9월 7일 시행)의 AI 입력 제한과 겹칠 수 있으니 공개 범위를 넓히기 전에 네이버 답변을 확인하세요
- `#lab` 주소를 아는 사람은 누구나 소스를 내려받을 수 있습니다

## 배포자 리포트 대시보드 (`/#admin`)

배포자만 보는 화면입니다. 일 / 주 / 월 / 년 단위로 아래를 모아 보여 주고 CSV로 내려받을 수 있습니다.

| 영역 | 출처 | 내용 |
|---|---|---|
| 방문 | GA4 Data API | 방문자 신규 방문자 세션 이탈률 참여 시간 페이지 조회 핵심 이벤트 |
| 유입 경로 / 이벤트 / 기기 | GA4 Data API | 소스와 매체별 세션 / 이벤트별 횟수 / 모바일과 PC 비율 |
| 사용 | 자체 기록 `tf_events` | 첫 버전 검색 수 / 성공 결과 없음 실패 한도 초과 / 키워드 조합 비교 수 / 많이 입력한 검색어 |

- 데이터는 `admin-report` 함수가 모읍니다. 요청 헤더 `x-admin-key`가 `ADMIN_DASHBOARD_KEY`와 같을 때만 응답합니다
- GA4 서비스 계정 키는 함수 Secrets에만 둡니다. 화면 코드에는 없습니다
- 대시보드에서는 GA4와 Meta 측정을 켜지 않고 "이 브라우저 방문은 통계에서 빼기"로 본인 방문을 뺄 수 있습니다
- 검색어는 GA4로 보내지 않고 서버 자체 기록에만 남깁니다. 저장 전에 이메일과 전화번호 모양을 지우고 30자로 자릅니다. IP와 계정 정보는 남기지 않습니다

| Secrets | 값 |
|---|---|
| `ADMIN_DASHBOARD_KEY` | 24자 이상 임의 문자열 (대시보드 입력용) |
| `GA4_PROPERTY_ID` | GA4 관리 > 속성 세부정보의 숫자 ID |
| `GA4_SERVICE_ACCOUNT_JSON` | Google Cloud 서비스 계정 키 JSON 전체 (이 계정 이메일을 GA4 속성에 뷰어로 추가) |

배포: 마이그레이션 7 `20261207010000_report_events.sql` 실행 후 `admin-report` `analyze-classic` `compare-trends` 함수 배포

### 키워드 조합 (실제 동작)

화면은 GNB 탭 두 개로 나뉩니다: **키워드 조합** (`#build`) / **AI 추출 예시** (`#ai`, 예시 데이터).

사용자가 씨앗 키워드에 수식어 필터(추천 비교 / 대상 / 종류 / 가격 / 방법 / 시기와 장소) 단어를 붙여 롱테일을 직접 조합하고
`compare-trends` 함수로 네이버 데이터랩 최근 12주 검색 추이를 비교합니다. **AI를 쓰지 않습니다.**

| 항목 | 내용 |
|---|---|
| 판정 | 최근 6주 평균과 이전 6주 평균의 변화율. +15% 이상 상승 / -15% 이하 하락 / 그 사이 변화 적음 / 값이 없으면 검색 신호 약함 |
| 한도 | 접속 IP 해시당 하루 20회 (`TREND_COMPARE_IP_DAILY`) / 전체 하루 300회 (`TREND_COMPARE_GLOBAL_DAILY`) |
| 끄기 | Supabase Secrets `TREND_COMPARE_ENABLED=false` |
| 기록 | `trend_compare_usage` 표에 IP 해시와 날짜별 횟수만 저장. 이틀 지난 기록은 자동 삭제 |
| 이벤트 | `combo_word_added` (category custom) / `trend_compared` (count up_count weak_count) / `combo_basket_copied` (count) |

배포: `supabase/migrations/20261202040000_trend_compare.sql` 실행 후 `npx supabase functions deploy compare-trends`

수식어 분류 근거: SEO 실무의 키워드 수식어 유형(대상 / 묘사와 종류 / 가격 / 시기와 장소 / 질문형)과 검색 의도 분류 Broder(2002, 정보 탐색 / 사이트 찾기 / 거래형).

### 롱테일 바구니 계정 저장
- 바구니는 누구나 브라우저에 담을 수 있고 로그인하면 `saved_keywords` 표에 저장됩니다 (회원당 30개).
- 검색 추이 비교는 로그인과 무관하게 열어 둡니다. 네이버 API 약관이 "정보 제공을 포함한 대가"를 받고 API 기능을 주는 것을 금지하기 때문입니다.
- 배포: `supabase/migrations/20261202050000_saved_keywords.sql` 실행

### 랜딩 측정 이벤트 (GA4)

| 이벤트 | 파라미터 | 의미 |
|---|---|---|
| `section_viewed` | `section` (why / how / demo / build / design / alert) | 섹션 도달 (스크롤 퍼널) |
| `landing_cta_clicked` | `cta` (hero_build / hero_demo / hero_github / github_header) | 버튼 클릭 |
| `sample_interacted` | `action` (drill / filter) `depth` `category` | 예시 체험 |
| `alert_subscribed` | `source` | 재개 알림 신청 (Meta `Lead`) |

GA4 관리 > 맞춤 정의에서 `section` `cta` `action` `category` `depth` `source`를 이벤트 범위 맞춤 측정기준으로 등록해야 보고서에 나옵니다.

알림 신청 확인 SQL:

```sql
select count(*), min(created_at), max(created_at) from public.launch_alerts;
```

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
- 구독하기는 아직 결제 없이 **얼리버드 사전 신청(waitlist + 설문)** 까지만 동작합니다. 결제 연동 위치는 `TODO(payment)`로 표시되어 있습니다.

## 유료 전환 장치

| 기능 | 동작 | 위치 |
|---|---|---|
| 블러 페이월 | PRO가 아니면 1번 관심사만 전체 공개, 2번부터 잠금. **잠긴 카드의 내용은 서버가 아예 보내지 않음** (블러만으로는 개발자도구로 보이기 때문) | `analyze-trend` STEP 12, `src/main.tsx` |
| 지표 상태 태그 | 강한 신호 / 검색 상승세 / 주제 연관성 높음 등. 내부 기준값이며 백분위가 아님 | `src/signalTags.ts` |
| 근거 기사 드로어 | 근거 기사 카드를 누르면 기사 제목·요약·원문 링크 패널 | `src/components/EvidenceDrawer.tsx` |
| 콘텐츠 기획하기 (PRO) | 블로그 목차 · 릴스 30초 대본 · 메타 광고 카피 3종 생성 (1회 = 하루 사용량 1회) | `supabase/functions/generate-content` |
| 주간 리포트 등록 | 관심 주제 저장(1인 10개). **발송은 아직 없음** — 수요 확인용 | `watch_topics` 테이블 |
| 얼리버드 설문 | 직무 · 기대 기능 · 연락 이메일 | `waitlist` 테이블 |

페이월 끄기: Supabase Edge Function Secrets에 `PAYWALL_FREE_INTERESTS=5` (기본 1)

### 더 파고들기 · 범주 칩 · 롱테일 바구니

| 기능 | 동작 | 제한 |
|---|---|---|
| 더 파고들기 | 관심사 카드의 🔍 버튼 → 그 관심사를 초점으로 기사를 다시 모아 더 좁은 하위 관심사 추출. 위쪽 경로(생성형 AI › …)로 이전 단계 복귀(재요청 없음) | 무료 1단계, PRO 3단계 (`analyze-trend`의 `DRILL_DEPTH_LIMIT`). 1단계 = 분석 1회 차감 |
| 범주 칩 | 관심사마다 대상 / 상황 / 문제 / 해결·도구 / 기타 중 하나로 분류, 위쪽 칩으로 필터 | — |
| 롱테일 바구니 | 카드의 ＋ 담기, 검색어 칩 클릭으로 담기. 브라우저(localStorage)에만 저장, 최대 30개 | 전체 복사는 무료 |
| 바구니 검증 (PRO) | 담은 키워드(최대 20개)의 최근 12주 검색 관심도 방향(상승/하락/변화 적음/데이터 없음) | `verify-keywords` 함수, 1회 = 사용량 1회 |

배포: `npx supabase functions deploy analyze-trend` / `npx supabase functions deploy verify-keywords`

### 이벤트 측정 (GA4 · Meta Pixel)
Vercel 환경변수에 `VITE_GA4_ID`, `VITE_META_PIXEL_ID`를 넣으면 켜집니다 (비우면 꺼짐).

| 이벤트 | 의미 | Meta 매핑 |
|---|---|---|
| `search_executed` | 분석 시작 | `Search` (표준) |
| `paywall_clicked` | 잠금 카드·PRO 기능·구독 버튼 클릭 (`source` 파라미터로 구분) | `PaywallClicked` (맞춤) |
| `subscribe_completed` | 얼리버드 사전 신청 완료 | `Lead` (표준) — 결제 연동 후 `Subscribe`로 변경 |
| `limit_reached`, `login_started`, `evidence_opened`, `content_generated`, `watch_topic_registered` | 보조 지표 | 맞춤 이벤트 |

검색어 원문은 외부로 보내지 않습니다(`query_length`만 전송).

데이터 확인 SQL:

```sql
-- 사전 신청 응답
select role, wanted_feature, count(*) from public.waitlist group by 1, 2 order by 3 desc;
-- 많이 등록된 관심 주제
select topic, count(*) from public.watch_topics group by 1 order by 2 desc limit 20;
```

### 배포 순서 (중요)
GitHub `main`에 푸시하면 Vercel은 **프론트만** 다시 배포합니다. DB와 Edge Function은 따로 반영해야 합니다.
아래 순서로 하면 서비스가 멈추는 시간 없이 바뀝니다.

1. **DB 마이그레이션 적용** (파일 이름 순서대로 5개)
   - Supabase 대시보드 > SQL Editor에 아래 두 파일을 순서대로 붙여넣고 각각 Run
     1. `supabase/migrations/20261202000000_auth_usage.sql`
     2. `supabase/migrations/20261202010000_growth.sql`
     3. `supabase/migrations/20261202030000_launch_alerts.sql` (랜딩 알림 신청)
     4. `supabase/migrations/20261202040000_trend_compare.sql` (키워드 조합 사용량)
     5. `supabase/migrations/20261202050000_saved_keywords.sql` (바구니 계정 저장)
     6. `supabase/migrations/20261207000000_public_quota.sql` (첫 버전 분석 하루 한도)
     7. `supabase/migrations/20261207010000_report_events.sql` (리포트 자체 기록)
   - 또는 CLI: `npx supabase link --project-ref <프로젝트 ref>` 후 `npx supabase db push`
2. **Supabase 대시보드 설정** (아래 "Supabase 대시보드 설정" 참고 — 최소한 Anonymous sign-ins는 켜야 함)
3. **Vercel 환경변수 확인**: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (필수), `VITE_GA4_ID`, `VITE_META_PIXEL_ID` (선택)
4. **프론트 배포**: GitHub에 푸시 → Vercel 자동 배포
   (새 프론트는 기존 함수와도 동작합니다. 이 시점엔 아직 횟수 제한이 서버에서 걸리지 않음)
5. **Edge Function 배포** — 이때부터 토큰 없는 호출이 401로 막힙니다
   - `npx supabase login`
   - `npx supabase link --project-ref <프로젝트 ref>`
   - `npx supabase functions deploy analyze-trend`
   - `npx supabase functions deploy generate-content`
   - `npx supabase functions deploy verify-keywords`
6. **확인**: 토큰 없이 호출하면 401이 나와야 합니다

   ```bash
   curl -i -X POST https://<프로젝트 ref>.supabase.co/functions/v1/analyze-trend \
     -H "Content-Type: application/json" -d '{"query":"테스트"}'
   ```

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
- 인스타그램·페이스북·카카오톡 앱 내부 브라우저에서는 Google이 로그인을 막으므로(403 disallowed_useragent),
  해당 환경에서는 Google 버튼을 숨기고 카카오 로그인 / 외부 브라우저 열기를 안내합니다 (`src/inAppBrowser.ts`).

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
