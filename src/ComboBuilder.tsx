import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabaseClient";
import { track } from "./analytics";

/*
 * 키워드 조합
 *
 * 씨앗 키워드에 수식어를 붙여 롱테일을 직접 만들고
 * 네이버 데이터랩 검색 추이로 비교합니다. AI는 쓰지 않습니다.
 *
 * 수식어 분류 근거
 *  - SEO 실무의 키워드 수식어 유형 (대상 / 묘사와 종류 / 가격 / 시기와 장소 / 질문형)
 *  - 검색 의도 분류 Broder(2002): 정보 탐색 / 사이트 찾기 / 거래형
 *  사람들이 "패딩"을 검색할 때 붙이는 말로 범용 칩을 골랐습니다.
 */

type FilterName =
  | "추천 비교"
  | "대상"
  | "종류"
  | "가격"
  | "방법"
  | "시기와 장소";

type Picked = { word: string; filter: FilterName };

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

const FILTERS: Record<FilterName, { hint: string; words: string[] }> = {
  "추천 비교": {
    hint: "사기 전에 비교하는 검색",
    words: ["추천", "순위", "브랜드", "후기", "비교"],
  },
  대상: {
    hint: "누가 쓰는지",
    words: ["여성", "남성", "아이", "20대", "직장인"],
  },
  종류: {
    hint: "모양과 크기와 종류",
    words: ["롱", "숏", "경량", "미니", "대용량"],
  },
  가격: {
    hint: "얼마에 사는지",
    words: ["가성비", "세일", "최저가", "저렴한", "아울렛"],
  },
  방법: {
    hint: "쓰고 관리하는 방법",
    words: ["세탁", "관리", "코디", "만들기", "보관"],
  },
  "시기와 장소": {
    hint: "언제 어디서",
    words: ["겨울", "출근", "여행", "캠핑", "편의점"],
  },
};

const FILTER_ORDER = Object.keys(FILTERS) as FilterName[];

const MAX_COMPARE = 5;
const MAX_WORD_LENGTH = 15;
const MAX_KEYWORD_LENGTH = 30;
const MAX_BASKET = 30;
const BASKET_KEY = "trendflow:combo-basket";

/* 검증된 범주형 팔레트 앞 5칸 (순서 고정) */
const SERIES_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac"];

const DIRECTION_LABEL: Record<Direction, string> = {
  up: "상승",
  down: "하락",
  flat: "변화 적음",
  weak: "검색 신호 약함",
};

const WEAK_HELP =
  "검색량이 데이터랩 집계 기준보다 적어 추이가 잡히지 않아요. 아직 찾는 사람이 적은 틈새일 수 있어요.";

const PROGRESS_STEPS = [
  { at: 0, label: "네이버 데이터랩에 요청하는 중" },
  { at: 40, label: "최근 12주 추이를 받는 중" },
  { at: 75, label: "상승과 하락을 판정하는 중" },
];

function normalize(text: string, max: number) {
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}

function readLocalBasket(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(BASKET_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((item) => typeof item === "string").slice(0, MAX_BASKET)
      : [];
  } catch {
    return [];
  }
}

function writeLocalBasket(items: string[]) {
  try {
    localStorage.setItem(BASKET_KEY, JSON.stringify(items));
  } catch {
    /* 저장 못 해도 화면에서는 유지 */
  }
}

function describeChange(result: CompareResult) {
  if (result.direction === "weak") return "최근 12주 동안 신호가 약해요";
  if (result.change === null) return "최근 들어 신호가 잡히기 시작했어요";
  const sign = result.change > 0 ? "+" : "";
  return `최근 6주 평균이 이전 6주보다 ${sign}${result.change}%`;
}

function formatPeriod(period: string) {
  const [, month, day] = period.split("-");
  return month && day ? `${Number(month)}.${Number(day)}` : period;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

/* ---------- 선 차트 ---------- */
function TrendChart({
  periods,
  results,
}: {
  periods: string[];
  results: CompareResult[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 640px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const width = narrow ? 340 : 560;
  const height = narrow ? 200 : 240;
  const pad = { top: 14, right: 12, bottom: 26, left: 30 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const count = Math.max(periods.length, 2);
  const x = (index: number) => pad.left + (innerW * index) / (count - 1);
  const y = (value: number) => pad.top + innerH - (innerH * value) / 100;

  const visible = results
    .map((result, index) => ({ result, color: SERIES_COLORS[index] }))
    .filter(({ result }) => result.direction !== "weak");

  return (
    <div className="cb-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="최근 12주 검색 추이 선 차트"
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const position = ((event.clientX - rect.left) / rect.width) * width;
          const index = Math.round(((position - pad.left) / innerW) * (count - 1));
          setHover(Math.min(Math.max(index, 0), periods.length - 1));
        }}
        onPointerLeave={() => setHover(null)}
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
            <text x={x(0)} y={height - 6} textAnchor="start" className="cb-axis">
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
            points={result.series.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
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
        <div className="cb-tooltip" role="status">
          <span className="cb-tooltip-date">{periods[hover]} 주</span>
          {results.map((result, index) => (
            <span key={result.keyword} className="cb-tooltip-row">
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

/* ---------- 삭제 확인 ---------- */
function ConfirmDialog({
  keyword,
  onCancel,
  onConfirm,
}: {
  keyword: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      className="tf-dialog-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        className="tf-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="tf-dialog-title"
      >
        <h3 id="tf-dialog-title">바구니에서 삭제할까요?</h3>
        <p>{keyword}</p>
        <div className="tf-dialog-actions">
          <button ref={cancelRef} type="button" onClick={onCancel}>
            취소
          </button>
          <button type="button" className="is-danger" onClick={onConfirm}>
            삭제
          </button>
        </div>
      </div>
    </div>
  );
}

export function ComboBuilder({
  isLoggedIn,
  onRequestLogin,
}: {
  isLoggedIn: boolean;
  onRequestLogin: () => void;
}) {
  const [seed, setSeed] = useState("패딩");
  const [activeFilter, setActiveFilter] = useState<FilterName>("추천 비교");
  const [picked, setPicked] = useState<Picked[]>([]);
  const [customWords, setCustomWords] = useState<Record<FilterName, string[]>>(
    () =>
      Object.fromEntries(FILTER_ORDER.map((name) => [name, []])) as unknown as Record<
        FilterName,
        string[]
      >
  );
  const [wordInput, setWordInput] = useState("");
  const [wordFirst, setWordFirst] = useState(false);
  const [extraInput, setExtraInput] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);

  const [phase, setPhase] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState("");
  const [response, setResponse] = useState<CompareResponse | null>(null);

  const [basket, setBasket] = useState<string[]>(() => readLocalBasket());
  const [basketNote, setBasketNote] = useState("");
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const resultRef = useRef<HTMLDivElement>(null);

  const cleanSeed = normalize(seed, MAX_WORD_LENGTH);

  /* ---------- 조합 후보 ---------- */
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

  /* 처음 나타난 조합만 자리가 있을 때 자동 선택 (사용자가 뺀 조합은 다시 넣지 않음) */
  const seenCandidates = useRef(new Set<string>());

  useEffect(() => {
    const fresh = candidates.filter((item) => !seenCandidates.current.has(item));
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

  /* ---------- 바구니: 로그인하면 계정에 저장 ---------- */
  useEffect(() => {
    if (!isLoggedIn) {
      setBasket(readLocalBasket());
      return;
    }

    let active = true;

    (async () => {
      const local = readLocalBasket();

      if (local.length) {
        await supabase.rpc("add_saved_keywords", { p_keywords: local });
        writeLocalBasket([]);
      }

      const { data, error } = await supabase
        .from("saved_keywords")
        .select("keyword, created_at")
        .order("created_at", { ascending: true });

      if (!active) return;

      if (error) {
        setBasketNote("계정 바구니를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.");
        return;
      }

      setBasket((data ?? []).map((row) => row.keyword as string));
      setBasketNote(local.length ? "이 기기에 담아 둔 키워드를 계정에 옮겼어요." : "");
    })();

    return () => {
      active = false;
    };
  }, [isLoggedIn]);

  async function addToBasket(keyword: string) {
    if (basket.includes(keyword)) return;

    if (basket.length >= MAX_BASKET) {
      setBasketNote(`바구니에는 ${MAX_BASKET}개까지 담을 수 있어요.`);
      return;
    }

    const next = [...basket, keyword];
    setBasket(next);

    if (isLoggedIn) {
      const { error } = await supabase.rpc("add_saved_keywords", { p_keywords: [keyword] });
      if (error) {
        setBasket(basket);
        setBasketNote("계정에 저장하지 못했어요. 다시 시도해 주세요.");
      }
    } else {
      writeLocalBasket(next);
    }
  }

  async function removeFromBasket(keyword: string) {
    const next = basket.filter((item) => item !== keyword);
    setBasket(next);
    track("combo_basket_removed", { count: next.length });

    if (isLoggedIn) {
      const { error } = await supabase.rpc("remove_saved_keyword", { p_keyword: keyword });
      if (error) {
        setBasket(basket);
        setBasketNote("삭제하지 못했어요. 다시 시도해 주세요.");
      }
    } else {
      writeLocalBasket(next);
    }
  }

  async function copyBasket() {
    try {
      await navigator.clipboard.writeText(basket.join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      track("combo_basket_copied", { count: basket.length });
    } catch {
      setBasketNote("복사하지 못했어요. 키워드를 길게 눌러 직접 복사해 주세요.");
    }
  }

  /* ---------- 수식어 ---------- */
  function togglePick(word: string, filter: FilterName) {
    if (picked.some((item) => item.word === word)) {
      setPicked(picked.filter((item) => item.word !== word));
      return;
    }

    setPicked([...picked, { word, filter }]);
    track("combo_word_added", {
      category: filter,
      custom: !FILTERS[filter].words.includes(word),
    });
  }

  function addCustomWord() {
    const word = normalize(wordInput, MAX_WORD_LENGTH);
    if (!word) return;

    if (!customWords[activeFilter].includes(word) && !FILTERS[activeFilter].words.includes(word)) {
      setCustomWords({ ...customWords, [activeFilter]: [...customWords[activeFilter], word] });
    }

    if (!picked.some((item) => item.word === word)) {
      setPicked([...picked, { word, filter: activeFilter }]);
      track("combo_word_added", { category: activeFilter, custom: true });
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
      setMessage("");
      return;
    }

    if (selected.length >= MAX_COMPARE) {
      setMessage(`한 번에 ${MAX_COMPARE}개까지 비교할 수 있어요. 다른 조합을 먼저 빼 주세요.`);
      return;
    }

    setMessage("");
    setSelected([...selected, keyword]);
  }

  /* ---------- 비교 ---------- */
  async function compare() {
    if (!selected.length || phase === "loading") return;

    setPhase("loading");
    setMessage("");
    setProgress(4);

    if (window.matchMedia("(max-width: 900px)").matches) {
      window.setTimeout(() => {
        resultRef.current?.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "start",
        });
      }, 50);
    }

    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      setProgress(Math.min(92, 4 + 88 * (1 - Math.exp(-elapsed / 1400))));
    }, 120);

    const { data, error } = await supabase.functions.invoke("compare-trends", {
      body: { keywords: selected },
    });

    window.clearInterval(timer);

    if (error || !data?.ok) {
      let text = "검색 추이를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";

      try {
        const context = (error as { context?: Response } | null)?.context;
        const body = context ? await context.json() : data;
        if (body?.message) text = body.message;
      } catch {
        /* 기본 문구 */
      }

      setPhase(response ? "done" : "error");
      setMessage(text);
      setProgress(0);
      return;
    }

    setProgress(100);

    const result = data as CompareResponse;

    window.setTimeout(
      () => {
        setResponse(result);
        setPhase("done");
      },
      prefersReducedMotion() ? 0 : 350
    );

    track("trend_compared", {
      count: result.results.length,
      up_count: result.results.filter((item) => item.direction === "up").length,
      weak_count: result.results.filter((item) => item.direction === "weak").length,
    });
  }

  const progressLabel =
    [...PROGRESS_STEPS].reverse().find((step) => progress >= step.at)?.label ??
    PROGRESS_STEPS[0].label;

  const summary = response
    ? (["up", "down", "flat", "weak"] as Direction[])
        .map((direction) => ({
          direction,
          count: response.results.filter((item) => item.direction === direction).length,
        }))
        .filter((item) => item.count > 0)
    : [];

  const chipWords = [
    ...FILTERS[activeFilter].words,
    ...customWords[activeFilter],
  ];

  return (
    <div className="cb">
      {/* ================= 왼쪽: 만들기 ================= */}
      <div className="cb-make">
        <label htmlFor="cb-seed" className="cb-title">
          씨앗 키워드
        </label>
        <input
          id="cb-seed"
          className="cb-seed"
          value={seed}
          maxLength={MAX_WORD_LENGTH}
          placeholder="예: 패딩"
          onChange={(event) => setSeed(event.target.value)}
        />

        <div className="cb-block">
          <div className="cb-title">수식어 필터</div>

          <div className="cb-filters" role="tablist" aria-label="수식어 필터">
            {FILTER_ORDER.map((name) => {
              const count = picked.filter((item) => item.filter === name).length;
              return (
                <button
                  key={name}
                  type="button"
                  role="tab"
                  aria-selected={activeFilter === name}
                  className={activeFilter === name ? "is-on" : ""}
                  onClick={() => setActiveFilter(name)}
                >
                  {name}
                  {count > 0 && <span className="cb-count">{count}</span>}
                </button>
              );
            })}
          </div>

          <p className="cb-hint">{FILTERS[activeFilter].hint}</p>

          <div className="cb-words">
            {chipWords.map((word) => {
              const on = picked.some((item) => item.word === word);
              return (
                <button
                  key={word}
                  type="button"
                  aria-pressed={on}
                  className={on ? "is-on" : ""}
                  onClick={() => togglePick(word, activeFilter)}
                >
                  {word}
                </button>
              );
            })}
          </div>

          <form
            className="cb-inline"
            onSubmit={(event) => {
              event.preventDefault();
              addCustomWord();
            }}
          >
            <label htmlFor="cb-word" className="tf-sr">
              {activeFilter} 수식어 직접 입력
            </label>
            <input
              id="cb-word"
              value={wordInput}
              maxLength={MAX_WORD_LENGTH}
              placeholder="수식어 직접 입력"
              onChange={(event) => setWordInput(event.target.value)}
            />
            <button type="submit">추가</button>
          </form>

          {picked.length > 0 && (
            <div className="cb-applied" aria-label="적용된 수식어">
              <span className="cb-applied-label">적용된 수식어</span>
              {picked.map((item) => (
                <button
                  key={item.word}
                  type="button"
                  className="cb-applied-chip"
                  aria-label={`${item.word} 빼기`}
                  onClick={() => togglePick(item.word, item.filter)}
                >
                  <small>{item.filter}</small>
                  {item.word}
                  <span aria-hidden="true">×</span>
                </button>
              ))}
              <button
                type="button"
                className="cb-applied-clear"
                onClick={() => setPicked([])}
              >
                모두 지우기
              </button>
            </div>
          )}
        </div>

        <div className="cb-block">
          <div className="cb-row">
            <span className="cb-title">
              비교할 조합 {selected.length}/{MAX_COMPARE}
            </span>
            <label className="cb-switch">
              <input
                type="checkbox"
                checked={wordFirst}
                onChange={(event) => setWordFirst(event.target.checked)}
              />
              수식어를 앞에
            </label>
          </div>

          <ul className="cb-combos">
            {candidates.map((keyword) => (
              <li key={keyword}>
                <label className={selected.includes(keyword) ? "is-on" : ""}>
                  <input
                    type="checkbox"
                    checked={selected.includes(keyword)}
                    onChange={() => toggleSelected(keyword)}
                  />
                  <span>{keyword}</span>
                  {keyword === cleanSeed && <em>기준</em>}
                </label>
              </li>
            ))}
          </ul>

          {candidates.length <= 1 && (
            <p className="cb-empty">수식어를 고르면 조합이 여기에 생겨요.</p>
          )}

          <form
            className="cb-inline"
            onSubmit={(event) => {
              event.preventDefault();
              addExtra();
            }}
          >
            <label htmlFor="cb-extra" className="tf-sr">
              조합 직접 입력
            </label>
            <input
              id="cb-extra"
              value={extraInput}
              maxLength={MAX_KEYWORD_LENGTH}
              placeholder="조합 통째로 입력 (예: 숏패딩 코디)"
              onChange={(event) => setExtraInput(event.target.value)}
            />
            <button type="submit">추가</button>
          </form>

          <button
            type="button"
            className="cb-compare"
            disabled={!selected.length || phase === "loading"}
            onClick={() => void compare()}
          >
            {phase === "loading" ? "비교하는 중" : "검색 추이 비교하기"}
          </button>

          {message && (
            <p className="cb-msg" role="alert">
              {message}
            </p>
          )}
        </div>
      </div>

      {/* ================= 오른쪽: 결과와 바구니 ================= */}
      <div className="cb-side">
        <div className="cb-result" ref={resultRef} aria-live="polite">
          {phase === "idle" && !response && (
            <div className="cb-placeholder">
              <svg viewBox="0 0 120 60" aria-hidden="true">
                <path d="M4 8 C 14 40, 30 50, 116 54" />
              </svg>
              <p>
                조합을 고르고 <strong>검색 추이 비교하기</strong>를 누르면
                최근 12주 추이가 여기에 나와요.
              </p>
            </div>
          )}

          {phase === "error" && !response && (
            <div className="cb-placeholder">
              <p>{message}</p>
            </div>
          )}

          {phase === "loading" && (
            <div className="cb-progress">
              <div className="cb-progress-head">
                <strong>{progressLabel}</strong>
                <span>{Math.round(progress)}%</span>
              </div>
              <div
                className="cb-progress-bar"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress)}
                aria-label="검색 추이 비교 진행"
              >
                <span style={{ width: `${progress}%` }} />
              </div>
              <ul className="cb-progress-list">
                {selected.map((keyword) => (
                  <li key={keyword}>{keyword}</li>
                ))}
              </ul>
            </div>
          )}

          {phase === "done" && response && (
            <div className="cb-done">
              <div className="cb-done-head">
                <span className="cb-done-check" aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                </span>
                <div>
                  <h3>비교 완료</h3>
                  <p>
                    {summary
                      .map((item) => `${DIRECTION_LABEL[item.direction]} ${item.count}`)
                      .join(" / ")}
                  </p>
                </div>
              </div>

              <TrendChart periods={response.periods} results={response.results} />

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
                      onClick={() => void addToBasket(result.keyword)}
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
                오늘 남은 비교 {response.remaining}회
              </p>
            </div>
          )}
        </div>

        <div className="cb-basket">
          <div className="cb-row">
            <span className="cb-title">롱테일 바구니 {basket.length}</span>
            {basket.length > 0 && (
              <button type="button" className="cb-text-btn" onClick={() => void copyBasket()}>
                {copied ? "복사됨" : "전체 복사"}
              </button>
            )}
          </div>

          {basket.length === 0 ? (
            <p className="cb-empty">비교 결과에서 담기를 누르면 여기에 모여요.</p>
          ) : (
            <ul className="cb-basket-list">
              {basket.map((keyword) => (
                <li key={keyword}>
                  <button
                    type="button"
                    aria-label={`${keyword} 삭제`}
                    onClick={() => setPendingDelete(keyword)}
                  >
                    {keyword}
                    <span aria-hidden="true">×</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <p className="cb-basket-foot">
            {basketNote ||
              (isLoggedIn ? (
                "계정에 저장되고 있어요."
              ) : (
                <>
                  지금은 이 기기에만 저장돼요.{" "}
                  <button type="button" className="cb-link" onClick={onRequestLogin}>
                    로그인하고 계정에 저장하기
                  </button>
                </>
              ))}
          </p>
        </div>
      </div>

      {pendingDelete && (
        <ConfirmDialog
          keyword={pendingDelete}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            const keyword = pendingDelete;
            setPendingDelete(null);
            void removeFromBasket(keyword);
          }}
        />
      )}
    </div>
  );
}
