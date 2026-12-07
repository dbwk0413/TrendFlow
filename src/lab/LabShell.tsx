import { useEffect, useState } from "react";
import { App as AnalysisApp } from "../AnalysisApp";
import { Landing } from "../Landing";
import { track } from "../analytics";
import { clearLabReturn, isLabHash, readLabReturn } from "../labMode";
import "../landing.css";
import "./lab.css";

/*
 * =========================================================
 * LAB: 첫 버전 이후 추가한 기능 모음 (주소 끝 #lab)
 *
 *  #lab          분석 앱 확장판 (src/AnalysisApp.tsx)
 *  #lab/combo    키워드 조합 랜딩 (src/Landing.tsx)
 *  #lab/combo/ai 키워드 조합 랜딩의 AI 추출 예시 탭
 *
 * 전체 소스 zip은 빌드할 때 scripts/make-source-zip.mjs가 만듭니다.
 * =========================================================
 */

type LabTab = "app" | "combo";

const COMBO_BASE = "#lab/combo";
const SOURCE_ZIP = "/downloads/trendflow-source.zip";

function tabFromHash(hash: string): LabTab {
  return hash.startsWith(COMBO_BASE) ? "combo" : "app";
}

export function LabShell() {
  const [tab, setTab] = useState<LabTab>(() =>
    tabFromHash(isLabHash() ? window.location.hash : readLabReturn() ?? "#lab")
  );

  /* 소셜 로그인에서 돌아온 경우: 토큰 처리가 끝난 뒤 원래 랩 주소로 되돌림 */
  useEffect(() => {
    const target = readLabReturn();
    if (!target) return;

    const timer = window.setTimeout(() => {
      if (!isLabHash()) {
        history.replaceState(null, "", target);
      }
      clearLabReturn();
    }, 1500);

    return () => window.clearTimeout(timer);
  }, []);

  /* 빈 링크(href="#")를 누르면 첫 버전으로 넘어가지 않도록 막음 */
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement | null)?.closest?.("a");
      if (anchor && anchor.getAttribute("href") === "#") {
        event.preventDefault();
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  function openTab(next: LabTab) {
    setTab(next);
    history.replaceState(null, "", next === "combo" ? COMBO_BASE : "#lab");
    window.scrollTo({ top: 0 });
    track("tab_viewed", { tab: `lab_${next}`, source: "lab_bar" });
  }

  return (
    <>
      <div className="lab-bar" role="navigation" aria-label="LAB">
        <div className="lab-bar-inner">
          <span className="lab-badge">LAB</span>
          <span className="lab-title">첫 버전 이후 추가한 기능</span>

          <div className="lab-tabs">
            <button
              type="button"
              className={tab === "app" ? "is-on" : ""}
              aria-current={tab === "app" ? "page" : undefined}
              onClick={() => openTab("app")}
            >
              분석 앱 확장판
            </button>
            <button
              type="button"
              className={tab === "combo" ? "is-on" : ""}
              aria-current={tab === "combo" ? "page" : undefined}
              onClick={() => openTab("combo")}
            >
              키워드 조합
            </button>
          </div>

          <div className="lab-actions">
            <a
              className="lab-download"
              href={SOURCE_ZIP}
              download
              onClick={() => track("source_downloaded", { tab })}
            >
              전체 소스 다운로드
            </a>
            <a className="lab-exit" href="/">
              첫 버전으로
            </a>
          </div>
        </div>
      </div>

      {tab === "app" ? <AnalysisApp /> : <Landing hashBase={COMBO_BASE} />}
    </>
  );
}
