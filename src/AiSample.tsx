import { useMemo, useState } from "react";
import { track } from "./analytics";

/*
 * AI 추출 예시 (예시 데이터)
 * 네이버 검색 API 이용 조건을 확인하는 동안 실제 분석 대신 화면 구성만 보여줍니다.
 */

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

function formatTrend(value: number) {
  return `${value > 0 ? "+" : ""}${value}%`;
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

export function SampleDemo() {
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
        예시 화면입니다. 실제 분석 결과가 아니라 AI 추출 기능이 어떻게
        보이는지 보여주기 위해 만든 값이에요.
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

