import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import {
  PRO_MONTHLY_PRICE,
  USAGE_LIMITS,
  type UsagePlan,
} from "../usageConfig";

type PlanModalProps = {
  open: boolean;
  onClose: () => void;
  plan: UsagePlan | null;
  isAnonymous: boolean;
  reason?: string;
  onRequireLogin: () => void;
  onJoinWaitlist: () => Promise<void>;
};

type WaitlistState =
  | "idle"
  | "loading"
  | "done"
  | "error";

export function PlanModal({
  open,
  onClose,
  plan,
  isAnonymous,
  reason,
  onRequireLogin,
  onJoinWaitlist,
}: PlanModalProps) {
  const [waitlistState, setWaitlistState] =
    useState<WaitlistState>("idle");

  /*
   * 모달을 다시 열 때 실패 상태만 초기화
   */
  useEffect(() => {
    if (open) {
      setWaitlistState((state) =>
        state === "error" ? "idle" : state
      );
    }
  }, [open]);

  async function handleWaitlist() {
    if (isAnonymous) {
      onRequireLogin();
      return;
    }

    setWaitlistState("loading");

    try {
      await onJoinWaitlist();
      setWaitlistState("done");
    } catch (error) {
      console.error(error);
      setWaitlistState("error");
    }
  }

  /*
   * TODO(payment): 토스페이먼츠 빌링 연동 후
   * "출시 알림 받기"를 결제 시작 버튼으로 교체하고,
   * 결제 승인 시 서버에서 public.set_user_plan(user_id, 'pro')를 호출
   */

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="tf-plan-title"
      size="lg"
    >
      <p className="eyebrow">PLANS</p>

      <h2
        id="tf-plan-title"
        className="tf-modal-title"
      >
        더 많이 분석하고 싶다면, PRO
      </h2>

      <p className="tf-modal-desc">
        {reason ??
          "무료로 매일 분석하고, 더 필요할 때 PRO로 넉넉하게 쓰세요."}
      </p>

      <div className="tf-plan-grid">
        <div
          className={[
            "tf-plan-card",
            plan === "free"
              ? "is-current"
              : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <div className="tf-plan-head">
            <strong>무료</strong>

            {plan === "free" && (
              <span className="tf-plan-chip">
                현재 이용 중
              </span>
            )}
          </div>

          <div className="tf-plan-price">
            0<span>원</span>
          </div>

          <ul>
            <li>
              하루 {USAGE_LIMITS.free}회 분석
              (로그인 시)
            </li>
            <li>
              롱테일 관심사 추출 · 트렌드 검증 ·
              의미 검증
            </li>
            <li>매일 자정(한국시간) 초기화</li>
          </ul>
        </div>

        <div
          className={[
            "tf-plan-card",
            "is-pro",
            plan === "pro"
              ? "is-current"
              : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <div className="tf-plan-head">
            <strong>PRO</strong>

            <span className="tf-plan-chip">
              {plan === "pro"
                ? "현재 이용 중"
                : "출시 예정"}
            </span>
          </div>

          <div className="tf-plan-price">
            {PRO_MONTHLY_PRICE.toLocaleString(
              "ko-KR"
            )}
            <span>원 / 월</span>
          </div>

          <ul>
            <li>더 넉넉한 하루 분석 횟수</li>
            <li>무료 플랜의 모든 기능</li>
            <li>추가 기능 곧 공개 예정</li>
          </ul>

          {plan !== "pro" && (
            <>
              <button
                type="button"
                className="tf-plan-cta"
                disabled={
                  waitlistState === "loading" ||
                  waitlistState === "done"
                }
                onClick={() => {
                  void handleWaitlist();
                }}
              >
                {waitlistState === "loading"
                  ? "신청 중..."
                  : waitlistState === "done"
                    ? "알림 신청 완료"
                    : isAnonymous
                      ? "로그인하고 출시 알림 받기"
                      : "출시 알림 받기"}
              </button>

              {waitlistState === "done" && (
                <p className="tf-plan-note is-success">
                  PRO가 열리면 가장 먼저
                  알려드릴게요.
                </p>
              )}

              {waitlistState === "error" && (
                <p className="tf-plan-note is-error">
                  신청에 실패했습니다. 잠시 후 다시
                  시도해 주세요.
                </p>
              )}
            </>
          )}
        </div>
      </div>

      <p className="tf-modal-legal">
        아직 결제는 진행되지 않습니다. 출시
        알림을 신청하면 PRO 오픈 소식을
        보내드려요.
      </p>
    </Modal>
  );
}
