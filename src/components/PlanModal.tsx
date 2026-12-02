import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import {
  PRO_MONTHLY_PRICE,
  PRO_TRIAL_HOURS,
  USAGE_LIMITS,
  type UsagePlan,
} from "../usageConfig";
import { track } from "../analytics";

export type WaitlistSurvey = {
  role?: string;
  feature?: string;
  contactEmail?: string;
};

type PlanModalProps = {
  open: boolean;
  onClose: () => void;
  plan: UsagePlan | null;
  isAnonymous: boolean;
  userEmail?: string | null;
  reason?: string;
  source?: string;
  onRequireLogin: () => void;
  onJoinWaitlist: (
    survey: WaitlistSurvey
  ) => Promise<void>;
  /* 아직 PRO 체험을 쓰지 않은 회원인지 */
  trialAvailable?: boolean;
  trialUntil?: string | null;
  onStartTrial?: () => Promise<void>;
  /* 비회원이 체험을 누르면 로그인으로 (없으면 onRequireLogin) */
  onRequireLoginForTrial?: () => void;
};

type Step =
  | "plans"
  | "survey"
  | "done";

const ROLE_OPTIONS = [
  "마케터",
  "콘텐츠 크리에이터",
  "기자/PD",
  "학생/취준생",
  "기타",
];

const FEATURE_OPTIONS: Array<{
  value: string;
  label: string;
}> = [
  { value: "all_interests", label: "숨겨진 관심사 전체 보기" },
  { value: "content_draft", label: "콘텐츠와 광고 카피 초안 생성" },
  { value: "weekly_report", label: "주간 트렌드 리포트" },
  { value: "more_analysis", label: "더 많은 분석 횟수" },
];

const PRO_FEATURES = [
  "숨겨진 롱테일 관심사 전체 공개",
  "이 주제로 콘텐츠 기획하기 (블로그 목차 / 릴스 대본 / 광고 카피 초안)",
  "더 넉넉한 하루 분석 횟수",
  "관심 주제 주간 리포트 (준비 중)",
];

function ChipGroup({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <div
      className="tf-chip-group"
      role="radiogroup"
      aria-label={label}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={
            value === option.value
              ? "tf-chip is-selected"
              : "tf-chip"
          }
          onClick={() => {
            onChange(
              value === option.value
                ? ""
                : option.value
            );
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function PlanModal({
  open,
  onClose,
  plan,
  isAnonymous,
  userEmail,
  reason,
  source,
  onRequireLogin,
  onJoinWaitlist,
  trialAvailable = false,
  trialUntil,
  onStartTrial,
  onRequireLoginForTrial,
}: PlanModalProps) {
  const [trialStarting, setTrialStarting] =
    useState(false);

  const [trialError, setTrialError] =
    useState("");

  /* 비회원은 가입하면 체험 가능, 회원은 아직 안 썼을 때만 */
  const canOfferTrial =
    Boolean(onStartTrial) &&
    plan !== "pro" &&
    plan !== "trial" &&
    (isAnonymous || trialAvailable);

  async function handleTrial() {
    if (isAnonymous) {
      (onRequireLoginForTrial ?? onRequireLogin)();
      return;
    }

    if (!onStartTrial) {
      return;
    }

    setTrialStarting(true);
    setTrialError("");

    try {
      await onStartTrial();
      onClose();
    } catch (error) {
      console.error(error);

      setTrialError(
        error instanceof Error &&
          /already used/i.test(error.message)
          ? "PRO 체험은 계정당 한 번만 쓸 수 있어요."
          : "체험을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요."
      );
    } finally {
      setTrialStarting(false);
    }
  }
  const [step, setStep] =
    useState<Step>("plans");

  const [role, setRole] = useState("");
  const [feature, setFeature] = useState("");
  const [contactEmail, setContactEmail] =
    useState("");

  const [submitting, setSubmitting] =
    useState(false);

  const [submitError, setSubmitError] =
    useState("");

  /*
   * 모달을 열 때마다 처음 화면으로 (완료 상태는 유지)
   */
  useEffect(() => {
    if (!open) {
      return;
    }

    setSubmitError("");
    setTrialError("");
    setStep((current) =>
      current === "done" ? "done" : "plans"
    );
    setContactEmail(
      (current) => current || userEmail || ""
    );
  }, [open, userEmail]);

  function handleStart() {
    if (isAnonymous) {
      onRequireLogin();
      return;
    }

    setStep("survey");
  }

  async function handleSubmit() {
    setSubmitting(true);
    setSubmitError("");

    try {
      await onJoinWaitlist({
        role: role || undefined,
        feature: feature || undefined,
        contactEmail:
          contactEmail.trim() || undefined,
      });

      track("subscribe_completed", {
        method: "waitlist",
        role: role || "none",
        feature: feature || "none",
        source: source ?? "unknown",
        value: PRO_MONTHLY_PRICE,
        currency: "KRW",
      });

      setStep("done");
    } catch (error) {
      console.error(error);

      setSubmitError(
        error instanceof Error &&
          /invalid email/i.test(error.message)
          ? "이메일 형식을 확인해 주세요."
          : "신청에 실패했습니다. 잠시 후 다시 시도해 주세요."
      );
    } finally {
      setSubmitting(false);
    }
  }

  /*
   * TODO(payment): 토스페이먼츠 빌링 연동 후
   * "얼리버드 사전 신청"을 결제 시작 버튼으로 교체하고,
   * 결제 승인 시 서버에서 public.set_user_plan(user_id, 'pro')를 호출.
   * Meta 이벤트도 Lead → Subscribe로 변경.
   */

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="tf-plan-title"
      size="lg"
    >
      {step === "plans" && (
        <>
          <p className="eyebrow">PLANS</p>

          <h2
            id="tf-plan-title"
            className="tf-modal-title"
          >
            숨겨진 관심사까지 전부 월{" "}
            {PRO_MONTHLY_PRICE.toLocaleString("ko-KR")}원
          </h2>

          <p className="tf-modal-desc">
            {reason ??
              "무료로 매일 1위 관심사를 확인하고 더 필요할 때 PRO로 전체 신호와 콘텐츠 초안까지 받아보세요."}
          </p>

          {canOfferTrial && (
            <div className="tf-trial-box">
              <div>
                <strong>
                  {isAnonymous
                    ? `가입하면 PRO ${PRO_TRIAL_HOURS}시간 무료 체험`
                    : `PRO ${PRO_TRIAL_HOURS}시간 무료 체험`}
                </strong>
                <p>
                  숨겨진 관심사 전체와 3단계 파고들기
                  그리고 콘텐츠 초안과 키워드 검증을
                  하루 {USAGE_LIMITS.trial}회까지 써 보세요.
                  카드 등록은 필요 없고 끝나면 자동으로
                  무료 플랜으로 돌아가요.
                </p>
              </div>

              <button
                type="button"
                className="tf-btn tf-btn-primary"
                disabled={trialStarting}
                onClick={() => {
                  void handleTrial();
                }}
              >
                {trialStarting
                  ? "시작하는 중..."
                  : isAnonymous
                    ? "가입하고 체험하기"
                    : "지금 체험 시작"}
              </button>
            </div>
          )}

          {trialError && (
            <p
              className="tf-modal-error"
              role="alert"
            >
              {trialError}
            </p>
          )}

          {plan === "trial" && trialUntil && (
            <p className="tf-trial-note">
              PRO 체험 중이에요.{" "}
              {new Date(trialUntil).toLocaleString(
                "ko-KR",
                {
                  timeZone: "Asia/Seoul",
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                }
              )}
              에 무료 플랜으로 돌아가요.
            </p>
          )}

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
                  (비회원 {USAGE_LIMITS.anonymous}회)
                </li>
                <li>
                  분석마다 1위 관심사 전체 공개
                </li>
                <li>
                  근거 기사 원문과 트렌드 검증
                </li>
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

                <span className="tf-plan-chip is-dark">
                  {plan === "pro"
                    ? "현재 이용 중"
                    : plan === "trial"
                      ? "체험 중"
                      : "얼리버드 모집"}
                </span>
              </div>

              <div className="tf-plan-price">
                {PRO_MONTHLY_PRICE.toLocaleString("ko-KR")}
                <span>원 / 월</span>
              </div>

              <ul>
                {PRO_FEATURES.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>

              {plan !== "pro" && (
                <button
                  type="button"
                  className="tf-plan-cta"
                  onClick={handleStart}
                >
                  {isAnonymous
                    ? "로그인하고 얼리버드 신청"
                    : "얼리버드 사전 신청"}
                </button>
              )}
            </div>
          </div>

          <p className="tf-modal-legal">
            아직 결제는 진행되지 않습니다. 사전
            신청하면 PRO 오픈 시 가장 먼저
            알려드려요.
          </p>
        </>
      )}

      {step === "survey" && (
        <>
          <p className="eyebrow">EARLY BIRD</p>

          <h2
            id="tf-plan-title"
            className="tf-modal-title"
          >
            얼리버드 사전 신청
          </h2>

          <p className="tf-modal-desc">
            PRO를 더 잘 만들기 위한 짧은
            질문이에요. 모두 선택 항목입니다.
          </p>

          <div className="tf-survey">
            <label className="tf-survey-label">
              어떤 일을 하시나요?
            </label>

            <ChipGroup
              label="직무"
              options={ROLE_OPTIONS.map((item) => ({
                value: item,
                label: item,
              }))}
              value={role}
              onChange={setRole}
            />

            <label className="tf-survey-label">
              PRO에서 가장 기대하는 기능은?
            </label>

            <ChipGroup
              label="기대 기능"
              options={FEATURE_OPTIONS}
              value={feature}
              onChange={setFeature}
            />

            <label
              className="tf-survey-label"
              htmlFor="tf-survey-email"
            >
              오픈 소식을 받을 이메일
            </label>

            <input
              id="tf-survey-email"
              className="tf-input"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={contactEmail}
              onChange={(event) => {
                setContactEmail(
                  event.target.value
                );
              }}
            />
          </div>

          {submitError && (
            <p
              className="tf-modal-error"
              role="alert"
            >
              {submitError}
            </p>
          )}

          <div className="tf-survey-actions">
            <button
              type="button"
              className="tf-btn tf-btn-secondary"
              onClick={() => {
                setStep("plans");
              }}
            >
              이전
            </button>

            <button
              type="button"
              className="tf-btn tf-btn-primary"
              disabled={submitting}
              onClick={() => {
                void handleSubmit();
              }}
            >
              {submitting
                ? "신청 중..."
                : "사전 신청 완료하기"}
            </button>
          </div>
        </>
      )}

      {step === "done" && (
        <div className="tf-done">
          <div
            className="tf-done-icon"
            aria-hidden="true"
          >
            ✓
          </div>

          <h2
            id="tf-plan-title"
            className="tf-modal-title"
          >
            사전 신청이 완료됐어요
          </h2>

          <p className="tf-modal-desc">
            PRO가 열리면 가장 먼저
            알려드릴게요. 그동안 무료 분석은
            계속 이용할 수 있어요.
          </p>

          <button
            type="button"
            className="tf-btn tf-btn-primary"
            onClick={onClose}
          >
            확인
          </button>
        </div>
      )}
    </Modal>
  );
}
