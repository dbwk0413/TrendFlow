import { createRoot } from "react-dom/client";
import { initAnalytics, track } from "./analytics";
import { resolveMode } from "./labMode";

/*
 * 기본 주소는 트렌드 플로우 첫 버전을 보여주고
 * 주소 끝에 #lab을 붙이면 이후 추가한 기능 모음(LAB)을 엽니다.
 *
 * 두 화면은 스타일이 서로 달라 같은 페이지에서 섞이면 깨지므로
 * 필요한 쪽만 불러오고 모드가 바뀌면 새로고침합니다.
 */

initAnalytics();

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("root element를 찾을 수 없습니다.");
}

const root = createRoot(rootElement);
const mode = resolveMode();

window.addEventListener("hashchange", () => {
  if (resolveMode() !== mode) {
    window.location.reload();
  }
});

if (mode === "lab") {
  document.title = "TrendFlow Lab";
  track("lab_opened", {});
  void import("./lab/LabShell").then(({ LabShell }) => {
    root.render(<LabShell />);
  });
} else {
  void import("./classic/ClassicApp").then(({ ClassicApp }) => {
    root.render(<ClassicApp />);
  });
}
