import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabaseClient";
import { track } from "./analytics";
import { ComboBuilder } from "./ComboBuilder";

/*
 * 포트폴리오 랜딩
 *
 * 실시간 분석은 네이버 검색 API 이용 조건을 확인하는 동안 닫아 두었습니다.
 * 이 페이지는 네이버 API를 호출하지 않으며 아래 결과는 모두 예시 데이터입니다.
 */

const GITHUB_URL = "https://github.com/dbwk0413/TrendFlow";

type Category = "대상" | "상황" | "문제" | "해결책";

type SampleInterest = {
  keyword: string;
  category: Category;
  score: number;
  trend: number;
  semantic: number;
  reason: string;
  children?: SampleInterest[];
};

/* 예시 데이터 (실제 분석 결과가 아님) */
const SAMPLE_TOPIC = "생성형 AI";

const SAMPLE: SampleInterest[] = [
  {
    keyword: "1인 마케터 AI 업무 자동화",
    category: "대상",
    score: 78,
    trend: 18,
    semantic: 0.82,
    reason:
      "작은 팀이 보고서와 콘텐츠 제작 시간을 AI로 줄였다는 사례가 여러 기사에서 반복됩니다.",
    children: [
      {
        keyword: "주간 성과 보고서 자동화",
        category: "문제",
        score: 74,
        trend: 15,
        semantic: 0.79,
        reason:
          "매주 반복되는 보고서 작성이 가장 먼저 자동화되는 업무로 자주 언급됩니다.",
      },
      {
        keyword: "AI 광고 카피 검수 체크리스트",
        category: "해결책",
        score: 69,
        trend: 8,
        semantic: 0.73,
        reason:
          "AI가 쓴 문구를 그대로 쓰기 전에 확인할 기준을 묻는 내용이 늘고 있습니다.",
      },
      {
        keyword: "스타트업 마케터 1인 운영",
        category: "대상",
        score: 61,
        trend: 5,
        semantic: 0.68,
        reason:
          "채용 대신 도구로 운영 범위를 넓히는 초기 팀 사례가 묶여서 등장합니다.",
      },
    ],
  },
  {
    keyword: "AI 생성 이미지 저작권",
    category: "문제",
    score: 72,
    trend: 9,
    semantic: 0.76,
    reason:
      "광고와 출판 현장에서 AI 이미지를 어디까지 써도 되는지 묻는 기사가 이어집니다.",
  },
  {
    keyword: "회의록 자동 요약 도구",
    category: "해결책",
    score: 66,
    trend: 12,
    semantic: 0.71,
    reason:
      "회의 기록을 자동으로 정리하는 도구 도입 사례가 업종을 가리지 않고 보입니다.",
  },
  {
    keyword: "시험 기간 AI 과제 활용",
    category: "상황",
    score: 58,
    trend: 6,
    semantic: 0.64,
    reason:
      "학기 말마다 과제와 AI 사용 기준을 둘러싼 학교 안내가 기사로 다뤄집니다.",
  },
];

const CATEGORIES: Array<"전체" | Category> = [
  "전체",
  "대상",
  "상황",
  "문제",
  "해결책",
];

const STEPS = [
  {
    title: "주제 입력",
    body: "알고 싶은 큰 주제를 넣습니다.",
    tool: "",
  },
  {
    title: "기사 수집",
    body: "주제와 관련된 최신 뉴스 기사를 모읍니다.",
    tool: "네이버 뉴스 검색 API",
  },
  {
    title: "관심사 추출",
    body: "기사에 반복해서 나오는 구체적인 맥락을 롱테일 후보로 뽑고 대상 / 상황 / 문제 / 해결책으로 나눕니다.",
    tool: "HyperCLOVA X",
  },
  {
    title: "트렌드 검증",
    body: "후보마다 최근 검색 관심도가 오르는지 내리는지 확인합니다.",
    tool: "네이버 데이터랩 검색어 트렌드",
  },
  {
    title: "의미 검증",
    body: "후보가 처음 주제와 근거 기사에 의미상 얼마나 가까운지 계산합니다.",
    tool: "CLOVA 임베딩",
  },
  {
    title: "Signal Score",
    body: "검색 추이와 의미 연관성을 합쳐 먼저 볼 후보부터 정렬합니다.",
    tool: "",
  },
];

const DESIGN_POINTS = [
  {
    title: "롱테일을 쪼개는 구조",
    body: "범주 칩으로 대상 / 상황 / 문제 / 해결책을 나누고 한 후보를 골라 최대 3단계까지 더 좁혀 들어갑니다.",
  },
  {
    title: "두 가지 기준의 교차 검증",
    body: "AI가 뽑은 후보를 그대로 믿지 않고 검색 추이와 의미 연관성으로 다시 걸러 Signal Score를 매깁니다.",
  },
  {
    title: "사용량과 비용 통제",
    body: "로그인 없는 세션에도 하루 횟수를 두고 분석이 실패하면 횟수를 돌려주도록 서버에서 처리했습니다.",
  },
  {
    title: "보안 설계",
    body: "모든 분석은 서버 함수에서만 실행되고 인증 없는 호출은 401로 막습니다. 비밀 키는 브라우저에 두지 않습니다.",
  },
  {
    title: "퍼널 측정 설계",
    body: "방문부터 예시 체험과 알림 신청까지 GA4 이벤트로 측정합니다. 사용자가 입력한 검색어 원문은 수집하지 않습니다.",
  },
  {
    title: "약관 리스크 대응",
    body: "네이버 검색 API 약관 개정을 확인한 뒤 AI 공개 분석을 멈추고 사용자가 직접 조합하고 데이터랩으로 검증하는 구조로 다시 설계했습니다.",
  },
];

const STACK = [
  "React",
  "TypeScript",
  "Vite",
  "Supabase",
  "PostgreSQL RLS",
  "Edge Functions",
  "HyperCLOVA X",
  "CLOVA 임베딩",
  "네이버 검색 API",
  "네이버 데이터랩",
  "Vercel",
  "GA4",
];

function formatTrend(value: number) {
  return `${value > 0 ? "+" : ""}${value}%`;
}

/* 섹션이 화면에 처음 들어올 때 한 번만 기록 */
function useSectionView(name: string) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const node = ref.current;

    if (!node || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          track("section_viewed", { section: name });
          observer.disconnect();
        }
      },
      { threshold: 0.4 }
    );

    observer.observe(node);

    return () => {
      observer.disconnect();
    };
  }, [name]);

  return ref;
}

function SampleCard({
  item,
  rank,
  canDrill,
  onDrill,
}: {
  item: SampleInterest;
  rank: number;
  canDrill: boolean;
  onDrill: () => void;
}) {
  return (
    <article className="lp-card">
      <div className="lp-card-top">
        <span className="lp-rank">
          {String(rank).padStart(2, "0")}
        </span>

        <span className="lp-cat">{item.category}</span>

        <span
          className="lp-score"
          title="Signal Score"
        >
          {item.score}
        </span>
      </div>

      <h4>{item.keyword}</h4>

      <p>{item.reason}</p>

      <dl className="lp-metrics">
        <div>
          <dt>검색 추이</dt>
          <dd>{formatTrend(item.trend)}</dd>
        </div>

        <div>
          <dt>의미 연관성</dt>
          <dd>{Math.round(item.semantic * 100)}%</dd>
        </div>
      </dl>

      {canDrill && (
        <button
          type="button"
          className="lp-drill"
          onClick={onDrill}
        >
          🔍 더 파고들기
        </button>
      )}
    </article>
  );
}

function SampleDemo() {
  const [path, setPath] = useState<SampleInterest[]>([]);
  const [category, setCategory] =
    useState<(typeof CATEGORIES)[number]>("전체");

  const items = path.length
    ? path[path.length - 1].children ?? []
    : SAMPLE;

  const visible = useMemo(
    () =>
      category === "전체"
        ? items
        : items.filter((item) => item.category === category),
    [items, category]
  );

  function drill(item: SampleInterest) {
    setPath([...path, item]);
    setCategory("전체");
    track("sample_interacted", {
      action: "drill",
      depth: path.length + 1,
    });
  }

  return (
    <div className="lp-demo">
      <div
        className="lp-sample-flag"
        role="note"
      >
        예시 데이터입니다. 화면 구성을 보여주기 위해 만든 값이며
        실제 분석 결과가 아닙니다.
      </div>

      <div className="lp-demo-query">
        <span>주제</span>
        <strong>{SAMPLE_TOPIC}</strong>
      </div>

      {path.length > 0 && (
      <nav
        className="lp-path"
        aria-label="파고든 경로"
      >
        <button
          type="button"
          className={path.length ? "" : "is-current"}
          onClick={() => {
            setPath([]);
            setCategory("전체");
          }}
        >
          {SAMPLE_TOPIC}
        </button>

        {path.map((item, index) => (
          <span key={item.keyword}>
            <span aria-hidden="true">›</span>
            <button
              type="button"
              className={
                index === path.length - 1 ? "is-current" : ""
              }
              onClick={() => {
                setPath(path.slice(0, index + 1));
                setCategory("전체");
              }}
            >
              {item.keyword}
            </button>
          </span>
        ))}
      </nav>
      )}

      <div
        className="lp-chips"
        role="radiogroup"
        aria-label="범주"
      >
        {CATEGORIES.map((name) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={category === name}
            className={category === name ? "is-on" : ""}
            onClick={() => {
              setCategory(name);
              track("sample_interacted", {
                action: "filter",
                category: name,
              });
            }}
          >
            {name}
          </button>
        ))}
      </div>

      <div className="lp-cards">
        {visible.map((item) => (
          <SampleCard
            key={item.keyword}
            item={item}
            rank={items.indexOf(item) + 1}
            canDrill={Boolean(item.children?.length)}
            onDrill={() => {
              drill(item);
            }}
          />
        ))}

        {visible.length === 0 && (
          <p className="lp-empty">
            이 범주에 해당하는 예시 후보가 없어요.
          </p>
        )}
      </div>
    </div>
  );
}

function AlertForm() {
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [status, setStatus] = useState<
    "idle" | "sending" | "done" | "error"
  >("idle");
  const [message, setMessage] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();

    if (!consent) {
      setStatus("error");
      setMessage("개인정보 수집에 동의해야 신청할 수 있어요.");
      return;
    }

    setStatus("sending");
    setMessage("");

    const { error } = await supabase.rpc(
      "subscribe_launch_alert",
      {
        p_email: email,
        p_consent: consent,
        p_source: "landing",
      }
    );

    if (error) {
      setStatus("error");
      setMessage(
        /invalid email/i.test(error.message)
          ? "이메일 형식을 확인해 주세요."
          : "신청에 실패했어요. 잠시 후 다시 시도해 주세요."
      );
      return;
    }

    track("alert_subscribed", { source: "landing" });
    setStatus("done");
    setMessage("신청됐어요. 실시간 분석이 다시 열리면 한 번 알려드릴게요.");
  }

  return (
    <form
      className="lp-form"
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <label
        htmlFor="lp-email"
        className="lp-sr"
      >
        이메일
      </label>

      <div className="lp-form-row">
        <input
          id="lp-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          placeholder="you@example.com"
          value={email}
          disabled={status === "done"}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
        />

        <button
          type="submit"
          disabled={status === "sending" || status === "done"}
        >
          {status === "sending"
            ? "신청 중"
            : status === "done"
              ? "신청 완료"
              : "알림 받기"}
        </button>
      </div>

      <label className="lp-consent">
        <input
          type="checkbox"
          checked={consent}
          disabled={status === "done"}
          onChange={(event) => {
            setConsent(event.target.checked);
          }}
        />
        <span>
          [필수] 개인정보 수집 동의
          <small>
            수집 항목은 이메일 하나이고 목적은 실시간 분석 재개 알림
            1회입니다. 알림을 보낸 뒤 바로 삭제하며 그 전에도 삭제를
            요청할 수 있습니다.
          </small>
        </span>
      </label>

      {message && (
        <p
          className={
            status === "error" ? "lp-form-msg is-error" : "lp-form-msg"
          }
          role={status === "error" ? "alert" : "status"}
        >
          {message}
        </p>
      )}
    </form>
  );
}

export function Landing() {
  const whyRef = useSectionView("why");
  const howRef = useSectionView("how");
  const demoRef = useSectionView("demo");
  const buildRef = useSectionView("build");
  const designRef = useSectionView("design");
  const alertRef = useSectionView("alert");

  function cta(name: string) {
    track("landing_cta_clicked", { cta: name });
  }

  return (
    <div className="lp">
      <header className="lp-gnb">
        <div className="lp-gnb-inner">
          <div className="lp-brand">
            <strong>TrendFlow</strong>
            <span>SonYujin Trend Flow Project</span>
          </div>

          <a
            className="lp-gnb-link"
            href={GITHUB_URL}
            target="_blank"
            rel="noreferrer"
            onClick={() => {
              cta("github_header");
            }}
          >
            GitHub
          </a>
        </div>
      </header>

      <main className="lp-main">
        <section className="lp-hero">
          <p className="lp-eyebrow">PORTFOLIO PROJECT</p>

          <h1>
            검색량 뒤에 숨은
            <br />
            다음 관심사를 찾는 도구
          </h1>

          <p className="lp-lead">
            뉴스 기사에서 롱테일 관심사를 뽑고 검색 추이와 의미
            연관성으로 다시 검증합니다. 기획과 데이터 설계부터 구현까지
            AI 코딩 도구를 활용해 직접 만들었습니다.
          </p>

          <p className="lp-status">
            <span aria-hidden="true" />
            AI 자동 추출은 네이버 이용 조건을 확인하는 동안 예시로 보여드리고
            직접 조합한 키워드의 검색 추이 비교는 실제로 동작합니다
          </p>

          <div className="lp-hero-cta">
            <a
              className="lp-btn is-primary"
              href="#build"
              onClick={() => {
                cta("hero_build");
              }}
            >
              직접 조합해 보기
            </a>

            <a
              className="lp-btn"
              href="#demo"
              onClick={() => {
                cta("hero_demo");
              }}
            >
              AI 추출 예시 보기
            </a>

            <a
              className="lp-btn"
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              onClick={() => {
                cta("hero_github");
              }}
            >
              GitHub 코드 보기
            </a>
          </div>
        </section>

        <section
          ref={whyRef}
          className="lp-section"
          id="why"
        >
          <p className="lp-eyebrow">WHY</p>
          <h2>왜 만들었나</h2>

          <div className="lp-grid-3">
            <div className="lp-box">
              <strong>문제</strong>
              <p>
                큰 키워드의 검색량에는 의도가 다른 검색이 함께 섞입니다.
                그래서 숫자만 보면 다음에 뜰 구체적인 관심사가 보이지
                않습니다.
              </p>
            </div>

            <div className="lp-box">
              <strong>가설</strong>
              <p>
                기사에 반복해서 등장하는 구체적인 맥락은 검색량보다 먼저
                움직입니다.
              </p>
            </div>

            <div className="lp-box">
              <strong>접근</strong>
              <p>
                기사에서 롱테일 후보를 뽑은 뒤 검색 추이와 의미 연관성 두
                가지로 다시 걸러냅니다.
              </p>
            </div>
          </div>
        </section>

        <section
          ref={howRef}
          className="lp-section"
          id="how"
        >
          <p className="lp-eyebrow">HOW IT WORKS</p>
          <h2>작동 방식</h2>

          <ol className="lp-steps">
            {STEPS.map((step, index) => (
              <li key={step.title}>
                <span className="lp-step-no">{index + 1}</span>
                <div>
                  <strong>{step.title}</strong>
                  <p>{step.body}</p>
                  {step.tool && (
                    <span className="lp-tool">{step.tool}</span>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section
          ref={demoRef}
          className="lp-section"
          id="demo"
        >
          <p className="lp-eyebrow">DEMO</p>
          <h2>AI 추출 결과 예시</h2>
          <p className="lp-sub">
            범주 칩을 누르거나 첫 번째 후보의 더 파고들기를 눌러 보세요.
          </p>

          <SampleDemo />
        </section>

        <section
          ref={buildRef}
          className="lp-section"
          id="build"
        >
          <p className="lp-eyebrow">TRY IT</p>
          <h2>직접 만들어 보기</h2>
          <p className="lp-sub">
            씨앗 키워드에 범주별 단어를 붙여 롱테일을 직접 만들고 네이버
            데이터랩 검색 추이로 바로 비교해 보세요. 이 기능은 AI를 쓰지
            않습니다.
          </p>

          <ComboBuilder />
        </section>

        <section
          ref={designRef}
          className="lp-section"
          id="design"
        >
          <p className="lp-eyebrow">WHAT I BUILT</p>
          <h2>설계 포인트</h2>

          <div className="lp-grid-3">
            {DESIGN_POINTS.map((point) => (
              <div
                key={point.title}
                className="lp-box"
              >
                <strong>{point.title}</strong>
                <p>{point.body}</p>
              </div>
            ))}
          </div>

          <ul
            className="lp-stack"
            aria-label="사용 기술"
          >
            {STACK.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </section>

        <section
          ref={alertRef}
          className="lp-section lp-alert"
          id="alert"
        >
          <h2>실시간 분석이 다시 열리면 알려드릴게요</h2>
          <p className="lp-sub">
            네이버의 이용 조건 확인이 끝나면 한 번만 메일을 보냅니다.
          </p>

          <AlertForm />
        </section>
      </main>

      <footer className="lp-footer">
        <p>
          AI 추출 결과는 모두 예시 데이터입니다. 직접 만들어 보기의 검색 추이
          비교만 네이버 데이터랩 API를 사용하며 AI에 네이버 데이터를 넣지
          않습니다.
        </p>
        <p>
          검색 추이 비교 횟수를 제한하기 위해 접속 IP를 원래 값으로 되돌릴 수
          없는 형태로 바꿔 하루 동안만 사용하고 이틀 뒤 지웁니다.
        </p>
        <p>© 2026 손유진 / TrendFlow</p>
      </footer>
    </div>
  );
}
