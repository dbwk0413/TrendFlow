/*
 * 지표 해석 상태 태그
 *
 * 숫자만 보고는 의미를 바로 알기 어려워서 붙이는 보조 라벨입니다.
 * 기준값은 TrendFlow 내부 휴리스틱이며, 다른 분석 결과와 비교한
 * 백분위(상위 n%)가 아닙니다. 데이터가 쌓이면 기준을 조정하세요.
 */

export type SignalTagTone =
  | "good"
  | "neutral"
  | "warn";

export type SignalTag = {
  label: string;
  tone: SignalTagTone;
  hint: string;
};

export const TAG_THRESHOLDS = {
  strongSignal: 70,
  notableSignal: 50,
  trendUp: 3,
  trendDown: -3,
  semanticHigh: 0.7,
  semanticLow: 0.5,
};

export function getSignalTags(interest: Interest): SignalTag[] {
  const tags: SignalTag[] = [];

  const score = interest.signal?.score ?? 0;
  const change = interest.trend?.change ?? 0;
  const semantic = interest.semantic?.score ?? 0;

  if (score >= TAG_THRESHOLDS.strongSignal) {
    tags.push({
      label: "강한 신호",
      tone: "good",
      hint: `Signal Score ${TAG_THRESHOLDS.strongSignal}점 이상`,
    });
  } else if (score >= TAG_THRESHOLDS.notableSignal) {
    tags.push({
      label: "주목할 신호",
      tone: "neutral",
      hint: `Signal Score ${TAG_THRESHOLDS.notableSignal}~${TAG_THRESHOLDS.strongSignal - 1}점`,
    });
  } else {
    tags.push({
      label: "약한 신호",
      tone: "warn",
      hint: `Signal Score ${TAG_THRESHOLDS.notableSignal}점 미만`,
    });
  }

  if (change >= TAG_THRESHOLDS.trendUp) {
    tags.push({
      label: "검색 상승세",
      tone: "good",
      hint: "최근 6주 평균 검색 관심도가 이전 6주보다 높아요",
    });
  } else if (change > 0) {
    tags.push({
      label: "소폭 상승",
      tone: "good",
      hint: "최근 검색 관심도가 조금 올랐어요",
    });
  } else if (change <= TAG_THRESHOLDS.trendDown) {
    tags.push({
      label: "검색 하락세",
      tone: "warn",
      hint: "최근 6주 평균 검색 관심도가 이전 6주보다 낮아요",
    });
  } else {
    tags.push({
      label: "검색 변화 적음",
      tone: "neutral",
      hint: "검색 관심도 변화가 크지 않아요. 아직 검색보다 기사에서 먼저 보이는 단계일 수 있어요",
    });
  }

  if (semantic >= TAG_THRESHOLDS.semanticHigh) {
    tags.push({
      label: "주제 연관성 높음",
      tone: "good",
      hint: "입력 주제와 근거 기사의 의미가 가까워요",
    });
  } else if (semantic < TAG_THRESHOLDS.semanticLow) {
    tags.push({
      label: "주제와 거리 있음",
      tone: "warn",
      hint: "입력 주제와 의미 거리가 있어요. 확장 주제로 검토하세요",
    });
  }

  return tags;
}
