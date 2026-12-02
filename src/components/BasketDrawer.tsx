import { useState } from "react";
import { Drawer } from "./Drawer";
import {
  BASKET_LIMIT,
  type BasketItem,
} from "../useBasket";

export type KeywordVerdict = {
  keyword: string;
  direction: "up" | "down" | "flat" | "no_data";
  change: number;
};

type BasketDrawerProps = {
  open: boolean;
  onClose: () => void;
  items: BasketItem[];
  isPro: boolean;
  verifying: boolean;
  verifyError: string;
  verdicts: Record<string, KeywordVerdict>;
  onRemove: (keyword: string) => void;
  onClear: () => void;
  onVerify: () => void;
};

const DIRECTION_LABEL: Record<
  KeywordVerdict["direction"],
  { label: string; tone: string }
> = {
  up: { label: "검색 상승", tone: "good" },
  flat: { label: "변화 적음", tone: "neutral" },
  down: { label: "검색 하락", tone: "warn" },
  no_data: { label: "검색 데이터 없음", tone: "neutral" },
};

export function BasketDrawer({
  open,
  onClose,
  items,
  isPro,
  verifying,
  verifyError,
  verdicts,
  onRemove,
  onClear,
  onVerify,
}: BasketDrawerProps) {
  const [copied, setCopied] = useState(false);

  function copyAll() {
    const text = items.map((item) => item.keyword).join("\n");

    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      labelledBy="tf-basket-title"
    >
      <p className="eyebrow">LONG-TAIL BASKET</p>

      <h2 id="tf-basket-title" className="tf-drawer-title">
        롱테일 바구니 {items.length}개
      </h2>

      <p className="tf-drawer-desc">
        탐색하면서 담은 키워드예요. 이 브라우저에만 저장되고 최대{" "}
        {BASKET_LIMIT}개까지 담을 수 있어요.
      </p>

      {items.length === 0 ? (
        <div className="tf-basket-empty">
          관심사 카드의 <b>＋ 담기</b>나 검색어 칩을 누르면 여기에
          모여요.
        </div>
      ) : (
        <>
          <div className="tf-basket-actions">
            <button
              type="button"
              className="tf-btn tf-btn-secondary"
              onClick={copyAll}
            >
              {copied ? "복사됨" : "전체 복사"}
            </button>

            <button
              type="button"
              className="tf-btn tf-btn-primary"
              disabled={verifying}
              onClick={onVerify}
            >
              {verifying
                ? "검증 중..."
                : "검색 추이 한 번에 검증"}
              {!isPro && <span className="pro-chip is-inverse">PRO</span>}
            </button>
          </div>

          {verifyError && (
            <p className="tf-modal-error" role="alert">
              {verifyError}
            </p>
          )}

          <ul className="tf-basket-list">
            {items.map((item) => {
              const verdict = verdicts[item.keyword];
              const meta = verdict ? DIRECTION_LABEL[verdict.direction] : null;

              return (
                <li key={item.keyword} className="tf-basket-item">
                  <div>
                    <strong>{item.keyword}</strong>
                    <small>{item.path.join(" › ")}</small>
                  </div>

                  <div className="tf-basket-side">
                    {meta && (
                      <span className={`signal-tag is-${meta.tone}`}>
                        {meta.label}
                        {verdict && verdict.direction !== "no_data"
                          ? ` ${verdict.change > 0 ? "+" : ""}${verdict.change}p`
                          : ""}
                      </span>
                    )}

                    <button
                      type="button"
                      className="tf-basket-remove"
                      aria-label={`${item.keyword} 빼기`}
                      onClick={() => onRemove(item.keyword)}
                    >
                      ×
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          <p className="tf-modal-legal">
            검증은 최근 12주 NAVER 검색 관심도의 방향(최근 6주 vs 이전
            6주)만 보여줘요. 키워드끼리 검색량 크기를 비교한 값은
            아닙니다. 검증 1회는 하루 사용 횟수 1회로 계산돼요.
          </p>

          <button
            type="button"
            className="tf-basket-clear"
            onClick={() => {
              if (window.confirm("바구니를 모두 비울까요?")) {
                onClear();
              }
            }}
          >
            바구니 비우기
          </button>
        </>
      )}
    </Drawer>
  );
}
