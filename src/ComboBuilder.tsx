import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabaseClient";
import { track } from "./analytics";

/*
 * 직접 만들어 보기
 *
 * 사용자가 씨앗 키워드와 범주별 단어를 골라 롱테일 조합을 직접 만들고
 * 네이버 데이터랩 검색 추이로 비교합니다. AI는 쓰지 않습니다.
 */

type CategoryName = "형태" | "대상" | "상황" | "문제" | "해결책";

type Picked = {
  word: string;
  category: CategoryName;
  custom: boolean;
};

type Direction = "up" | "down" | "flat" | "weak";

type CompareResult = {
  keyword: string;
  series: number[];
  direction: Direction;
  change: number | null;
};

type CompareResponse = {
  ok: boolean;
  periods: string[];
  results: CompareResult[];
  source: string;
  remaining: number;
};

const CATEGORY_HINTS: Record<CategoryName, { hint: string; words: string[] }> = {
  형태: {
    hint: "어떤 모양이나 제품으로 바뀌나",
    words: ["과자", "음료", "아이스크림", "밀키트", "굿즈"],
  },
  대상: {
    hint: "누가 찾나",
    words: ["아이", "직장인", "대학생", "다이어트", "반려동물"],
  },
  상황: {
    hint: "언제 어디서 찾나",
    words: ["겨울", "캠핑", "편의점", "선물", "집에서"],
  },
  문제: {
    hint: "무엇이 불편하거나 궁금한가",
    words: ["칼로리", "가격", "보관", "위생", "알레르기"],
  },
  해결책: {
    hint: "어떻게 해결하나",
    words: ["만들기", "에어프라이어", "파는 곳", "추천", "레시피"],
  },
};

const CATEGORY_ORDER = Object.keys(CATEGORY_HINTS) as CategoryName[];

const MAX_COMPARE = 5;
const MAX_WORD_LENGTH = 15;
const MAX_KEYWORD_LENGTH = 30;
const BASKET_KEY = "trendflow:combo-basket";

/* 차트 색: 검증된 범주형 팔레트 앞 5칸 (dataviz 기준, 순서 고정) */
const SERIES_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac"];

const DIRECTION_LABEL: Record<Direction, string> = {
  up: "상승",
  down: "하락",
  flat: "변화 적음",
  weak: "검색 신호 약함",
};

const WEAK_HELP =
  "검색량이 데이터랩 집계 기준보다 적어 추이가 잡히지 않아요. 아직 찾는 사람이 적은 틈새일 수 있어요.";

function normalize(text: string, max: number) {
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}

function readBasket(): string[] {
  try {
    const raw = localStorage.getItem(BASKET_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item) => typeof item === "string").slice(0, 30)
      : [];
  } catch {
    return [];
  }
}

function writeBasket(items: string[]) {
  try {
    localStorage.setItem(BASKET_KEY, JSON.stringify(items));
  } catch {
    /* 저장 못 해도 화면에서는 유지 */
  }
}

function describeChange(result: CompareResult) {
  if (result.direction === "weak") {
    return "최근 12주 동안 신호가 약해요";
  }

  if (result.change === null) {
    return "최근 들어 신호가 잡히기 시작했어요";
  }

  const sign = result.change > 0 ? "+" : "";
  return `최근 6주 평균이 이전 6주보다 ${sign}${result.change}%`;
}

function formatPeriod(period: string) {
  const [, month, day] = period.split("-");
  return month && day ? `${Number(month)}.${Number(day)}` : period;
}

/* ---------- 추이 차트 (한 요청 안에서 같은 기준이라 하나의 축으로 그림) ---------- */
function TrendChart({
  periods,
  results,
}: {
  periods: string[];
  results: CompareResult[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [narrow, setNarrow] = useState(false);

  /* 좁은 화면에서는 좌표계를 줄여 글자와 선이 작아지지 않게 함 */
  useEffect(() => {
    const query = window.matchMedia("(max-width: 640px)");
    const update = () => {
      setNarrow(query.matches);
    };
    update();
    query.addEventListener("change", update);
    return () => {
      query.removeEventListener("change", update);
    };
  }, []);

  const width = narrow ? 340 : 640;
  const height = narrow ? 200 : 220;
  const pad = { top: 12, right: 12, bottom: 26, left: 32 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const count = Math.max(periods.length, 2);
  const x = (index: number) => pad.left + (innerW * index) / (count - 1);
  const y = (value: number) => pad.top + innerH - (innerH * value) / 100;

  function handleMove(event: React.PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width;
    const position = ratio * width;
    const index = Math.round(((position - pad.left) / innerW) * (count - 1));
    setHover(Math.min(Math.max(index, 0), periods.length - 1));
  }

  const visible = results
    .map((result, index) => ({ result, color: SERIES_COLORS[index] }))
    .filter(({ result }) => result.direction !== "weak");

  return (
    <div className="cb-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="최근 12주 검색 추이 비교 그래프"
        onPointerMove={handleMove}
        onPointerLeave={() => {
          setHover(null);
        }}
      >
        {[0, 50, 100].map((tick) => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              className="cb-grid"
            />
            <text
              x={pad.left - 6}
              y={y(tick) + 4}
              textAnchor="end"
              className="cb-axis"
            >
              {tick}
            </text>
          </g>
        ))}

        {periods.length > 0 && (
          <>
            <text
              x={x(0)}
              y={height - 6}
              textAnchor="start"
              className="cb-axis"
            >
              {formatPeriod(periods[0])}
            </text>
            <text
              x={x(periods.length - 1)}
              y={height - 6}
              textAnchor="end"
              className="cb-axis"
            >
              {formatPeriod(periods[periods.length - 1])}
            </text>
          </>
        )}

        {visible.map(({ result, color }) => (
          <polyline
            key={result.keyword}
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={result.series
              .map((value, index) => `${x(index)},${y(value)}`)
              .join(" ")}
          />
        ))}

        {hover !== null && (
          <g>
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={pad.top}
              y2={pad.top + innerH}
              className="cb-crosshair"
            />
            {visible.map(({ result, color }) => (
              <circle
                key={result.keyword}
                cx={x(hover)}
                cy={y(result.series[hover] ?? 0)}
                r={4}
                fill={color}
                stroke="#fff"
                strokeWidth={2}
              />
            ))}
          </g>
        )}
      </svg>

      {hover !== null && periods[hover] && (
        <div
          className="cb-tooltip"
          role="status"
        >
          <span className="cb-tooltip-date">
            {periods[hover]} 주
          </span>
          {results.map((result, index) => (
            <span
              key={result.keyword}
              className="cb-tooltip-row"
            >
              <i style={{ background: SERIES_COLORS[index] }} />
              <strong>
                {result.direction === "weak"
                  ? "약함"
                  : Math.round(result.series[hover] ?? 0)}
              </strong>
              <span>{result.keyword}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function ComboBuilder() {
  const [seed, setSeed] = useState("붕어빵");
  const [activeCategory, setActiveCategory] =
    useState<CategoryName>("형태");
  const [picked, setPicked] = useState<Picked[]>([]);
  const [customWords, setCustomWords] = useState<
    Record<CategoryName, string[]>
  >({ 형태: [], 대상: [], 상황: [], 문제: [], 해결책: [] });
  const [wordInput, setWordInput] = useState("");
  const [wordFirst, setWordFirst] = useState(false);
  const [extraInput, setExtraInput] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "error">(
    "idle"
  );
  const [message, setMessage] = useState("");
  const [response, setResponse] = useState<CompareResponse | null>(null);
  const [basket, setBasket] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setBasket(readBasket());
  }, []);

  const cleanSeed = normalize(seed, MAX_WORD_LENGTH);

  /* 조합 후보: 씨앗 자체 + 씨앗과 단어 조합 + 직접 입력한 조합 */
  const candidates = useMemo(() => {
    const list: string[] = [];
    const push = (keyword: string) => {
      const value = normalize(keyword, MAX_KEYWORD_LENGTH);
      if (value && !list.includes(value)) list.push(value);
    };

    if (cleanSeed) {
      push(cleanSeed);
      for (const item of picked) {
        push(wordFirst ? `${item.word} ${cleanSeed}` : `${cleanSeed} ${item.word}`);
      }
    }

    extras.forEach(push);

    return list;
  }, [cleanSeed, picked, wordFirst, extras]);

  /*
   * 후보가 바뀌면 사라진 항목은 선택에서 빼고
   * 처음 나타난 항목만 자리가 있을 때 자동 선택 (사용자가 직접 뺀 항목은 다시 넣지 않음)
   */
  const seenCandidates = useRef(new Set<string>());

  useEffect(() => {
    const fresh = candidates.filter(
      (item) => !seenCandidates.current.has(item)
    );
    fresh.forEach((item) => seenCandidates.current.add(item));

    setSelected((current) => {
      const kept = current.filter((item) => candidates.includes(item));
      for (const item of fresh) {
        if (kept.length >= MAX_COMPARE) break;
        if (!kept.includes(item)) kept.push(item);
      }
      return kept;
    });
  }, [candidates]);

  function togglePick(word: string, category: CategoryName, custom: boolean) {
    const exists = picked.some((item) => item.word === word);

    if (exists) {
      setPicked(picked.filter((item) => item.word !== word));
      return;
    }

    setPicked([...picked, { word, category, custom }]);
    track("combo_word_added", { category, custom });
  }

  function addCustomWord() {
    const word = normalize(wordInput, MAX_WORD_LENGTH);

    if (!word) return;

    if (!customWords[activeCategory].includes(word)) {
      setCustomWords({
        ...customWords,
        [activeCategory]: [...customWords[activeCategory], word],
      });
    }

    if (!picked.some((item) => item.word === word)) {
      setPicked([...picked, { word, category: activeCategory, custom: true }]);
      track("combo_word_added", { category: activeCategory, custom: true });
    }

    setWordInput("");
  }

  function addExtra() {
    const keyword = normalize(extraInput, MAX_KEYWORD_LENGTH);
    if (!keyword) return;
    if (!extras.includes(keyword)) setExtras([...extras, keyword]);
    setExtraInput("");
  }

  function toggleSelected(keyword: string) {
    if (selected.includes(keyword)) {
      setSelected(selected.filter((item) => item !== keyword));
      return;
    }

    if (selected.length >= MAX_COMPARE) {
      setMessage(`한 번에 ${MAX_COMPARE}개까지 비교할 수 있어요.`);
      return;
    }

    setMessage("");
    setSelected([...selected, keyword]);
  }

  async function compare() {
    if (!selected.length || status === "loading") return;

    setStatus("loading");
    setMessage("");

    const { data, error } = await supabase.functions.invoke(
      "compare-trends",
      { body: { keywords: selected } }
    );

    if (error || !data?.ok) {
      let text = "검색 추이를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";

      try {
        const context = (error as { context?: Response } | null)?.context;
        const body = context ? await context.json() : data;
        if (body?.message) text = body.message;
      } catch {
        /* 기본 문구 사용 */
      }

      setStatus("error");
      setMessage(text);
      return;
    }

    const result = data as CompareResponse;

    setResponse(result);
    setStatus("idle");

    track("trend_compared", {
      count: result.results.length,
      up_count: result.results.filter((item) => item.direction === "up").length,
      weak_count: result.results.filter((item) => item.direction === "weak").length,
    });
  }

  function addToBasket(keyword: string) {
    if (basket.includes(keyword) || basket.length >= 30) return;
    const next = [...basket, keyword];
    setBasket(next);
    writeBasket(next);
  }

  function removeFromBasket(keyword: string) {
    const next = basket.filter((item) => item !== keyword);
    setBasket(next);
    writeBasket(next);
  }

  async function copyBasket() {
    try {
      await navigator.clipboard.writeText(basket.join("\n"));
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 1600);
      track("combo_basket_copied", { count: basket.length });
    } catch {
      setMessage("복사하지 못했어요. 목록을 길게 눌러 직접 복사해 주세요.");
    }
  }

  const hintWords = [
    ...CATEGORY_HINTS[activeCategory].words,
    ...customWords[activeCategory].filter(
      (word) => !CATEGORY_HINTS[activeCategory].words.includes(word)
    ),
  ];

  return (
    <div className="cb">
      {/* 1. 씨앗 */}
      <div className="cb-step">
        <span className="cb-step-no">1</span>
        <div className="cb-step-body">
          <label
            htmlFor="cb-seed"
            className="cb-label"
          >
            씨앗 키워드
          </label>
          <input
            id="cb-seed"
            className="cb-input"
            value={seed}
            maxLength={MAX_WORD_LENGTH}
            placeholder="예: 붕어빵"
            onChange={(event) => {
              setSeed(event.target.value);
            }}
          />
        </div>
      </div>

      {/* 2. 범주별 단어 */}
      <div className="cb-step">
        <span className="cb-step-no">2</span>
        <div className="cb-step-body">
          <span className="cb-label">범주를 고르고 붙일 단어를 누르거나 직접 입력하세요</span>

          <div
            className="cb-tabs"
            role="tablist"
            aria-label="범주"
          >
            {CATEGORY_ORDER.map((name) => {
              const count = picked.filter((item) => item.category === name).length;
              return (
                <button
                  key={name}
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === name}
                  className={activeCategory === name ? "is-on" : ""}
                  onClick={() => {
                    setActiveCategory(name);
                  }}
                >
                  {name}
                  {count > 0 && <span className="cb-count">{count}</span>}
                </button>
              );
            })}
          </div>

          <p className="cb-hint">{CATEGORY_HINTS[activeCategory].hint}</p>

          <div className="cb-words">
            {hintWords.map((word) => {
              const on = picked.some((item) => item.word === word);
              return (
                <button
                  key={word}
                  type="button"
                  aria-pressed={on}
                  className={on ? "is-on" : ""}
                  onClick={() => {
                    togglePick(
                      word,
                      activeCategory,
                      !CATEGORY_HINTS[activeCategory].words.includes(word)
                    );
                  }}
                >
                  {on ? "✓ " : "+ "}
                  {word}
                </button>
              );
            })}
          </div>

          <form
            className="cb-inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              addCustomWord();
            }}
          >
            <label
              htmlFor="cb-word"
              className="lp-sr"
            >
              {activeCategory} 단어 직접 입력
            </label>
            <input
              id="cb-word"
              className="cb-input"
              value={wordInput}
              maxLength={MAX_WORD_LENGTH}
              placeholder={`${activeCategory} 단어 직접 입력`}
              onChange={(event) => {
                setWordInput(event.target.value);
              }}
            />
            <button type="submit">추가</button>
          </form>
        </div>
      </div>

      {/* 3. 조합 고르기 */}
      <div className="cb-step">
        <span className="cb-step-no">3</span>
        <div className="cb-step-body">
          <div className="cb-row-between">
            <span className="cb-label">
              비교할 조합 고르기 ({selected.length}/{MAX_COMPARE})
            </span>

            <label className="cb-toggle">
              <input
                type="checkbox"
                checked={wordFirst}
                onChange={(event) => {
                  setWordFirst(event.target.checked);
                }}
              />
              단어를 앞에 붙이기
            </label>
          </div>

          <div className="cb-candidates">
            {candidates.map((keyword) => (
              <label
                key={keyword}
                className={
                  selected.includes(keyword) ? "cb-cand is-on" : "cb-cand"
                }
              >
                <input
                  type="checkbox"
                  checked={selected.includes(keyword)}
                  onChange={() => {
                    toggleSelected(keyword);
                  }}
                />
                <span>{keyword}</span>
                {keyword === cleanSeed && <em>기준</em>}
              </label>
            ))}

            {candidates.length <= 1 && (
              <p className="cb-empty">
                2번에서 단어를 고르면 조합이 여기에 만들어져요.
              </p>
            )}
          </div>

          <form
            className="cb-inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              addExtra();
            }}
          >
            <label
              htmlFor="cb-extra"
              className="lp-sr"
            >
              조합 직접 입력
            </label>
            <input
              id="cb-extra"
              className="cb-input"
              value={extraInput}
              maxLength={MAX_KEYWORD_LENGTH}
              placeholder="조합 직접 입력 (예: 팥붕 슈붕)"
              onChange={(event) => {
                setExtraInput(event.target.value);
              }}
            />
            <button type="submit">추가</button>
          </form>

          <button
            type="button"
            className="cb-compare"
            disabled={!selected.length || status === "loading"}
            onClick={() => {
              void compare();
            }}
          >
            {status === "loading"
              ? "네이버 데이터랩에서 불러오는 중"
              : "검색 추이 비교하기"}
          </button>

          {message && (
            <p
              className={status === "error" ? "cb-msg is-error" : "cb-msg"}
              role={status === "error" ? "alert" : "status"}
            >
              {message}
            </p>
          )}
        </div>
      </div>

      {/* 4. 결과 */}
      {response && (
        <div
          className={status === "loading" ? "cb-result is-loading" : "cb-result"}
        >
          <TrendChart
            periods={response.periods}
            results={response.results}
          />

          <ul className="cb-legend">
            {response.results.map((result, index) => (
              <li key={result.keyword}>
                <i
                  className={result.direction === "weak" ? "is-weak" : ""}
                  style={{ background: SERIES_COLORS[index] }}
                />
                <div className="cb-legend-text">
                  <strong>{result.keyword}</strong>
                  <span>{describeChange(result)}</span>
                </div>
                <span
                  className={`cb-badge is-${result.direction}`}
                  title={result.direction === "weak" ? WEAK_HELP : undefined}
                >
                  {DIRECTION_LABEL[result.direction]}
                </span>
                <button
                  type="button"
                  className="cb-add"
                  disabled={basket.includes(result.keyword)}
                  onClick={() => {
                    addToBasket(result.keyword);
                  }}
                >
                  {basket.includes(result.keyword) ? "담음" : "담기"}
                </button>
              </li>
            ))}
          </ul>

          {response.results.some((result) => result.direction === "weak") && (
            <p className="cb-note">
              <strong>검색 신호 약함</strong> {WEAK_HELP}
            </p>
          )}

          <p className="cb-source">
            출처: {response.source} / 최근 12주 / 한 번에 비교한 키워드 중
            가장 높은 주를 100으로 둔 상대값 / 오늘 남은 비교{" "}
            {response.remaining}회
          </p>
        </div>
      )}

      {/* 5. 바구니 */}
      {basket.length > 0 && (
        <div className="cb-basket">
          <div className="cb-row-between">
            <span className="cb-label">
              롱테일 바구니 ({basket.length})
            </span>
            <div className="cb-basket-actions">
              <button
                type="button"
                onClick={() => {
                  void copyBasket();
                }}
              >
                {copied ? "복사됨" : "전체 복사"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setBasket([]);
                  writeBasket([]);
                }}
              >
                비우기
              </button>
            </div>
          </div>

          <ul>
            {basket.map((keyword) => (
              <li key={keyword}>
                <span>{keyword}</span>
                <button
                  type="button"
                  aria-label={`${keyword} 빼기`}
                  onClick={() => {
                    removeFromBasket(keyword);
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
