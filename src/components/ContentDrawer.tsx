import { useState } from "react";
import { Drawer } from "./Drawer";

export type ContentDraft = {
  blog: {
    title: string;
    outline: string[];
  };
  reels: {
    hook: string;
    scenes: Array<{
      time: string;
      visual: string;
      script: string;
    }>;
    cta: string;
  };
  adCopies: Array<{
    hook: string;
    body: string;
    cta: string;
  }>;
};

type ContentDrawerProps = {
  open: boolean;
  onClose: () => void;
  keyword: string;
  loading: boolean;
  error: string;
  content: ContentDraft | null;
  onRetry: () => void;
};

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      className="tf-copy"
      onClick={() => {
        void navigator.clipboard
          ?.writeText(text)
          .then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
          });
      }}
    >
      {copied ? "복사됨" : "복사"}
    </button>
  );
}

function blogToText(content: ContentDraft) {
  return [content.blog.title, "", ...content.blog.outline].join("\n");
}

function reelsToText(content: ContentDraft) {
  return [
    `[훅] ${content.reels.hook}`,
    ...content.reels.scenes.map(
      (scene) => `[${scene.time}] 화면: ${scene.visual}\n대사: ${scene.script}`
    ),
    `[CTA] ${content.reels.cta}`,
  ].join("\n");
}

function adToText(copy: ContentDraft["adCopies"][number]) {
  return [copy.hook, copy.body, copy.cta].filter(Boolean).join("\n");
}

export function ContentDrawer({
  open,
  onClose,
  keyword,
  loading,
  error,
  content,
  onRetry,
}: ContentDrawerProps) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      labelledBy="tf-content-title"
    >
      <p className="eyebrow">CONTENT DRAFT · PRO</p>

      <h2
        id="tf-content-title"
        className="tf-drawer-title"
      >
        {keyword}
      </h2>

      <p className="tf-drawer-desc">
        근거 기사를 바탕으로 만든 초안이에요.
        기사에 없는 수치는 넣지 않도록 했지만,
        게시 전에 사실관계를 꼭 확인해 주세요.
      </p>

      {loading && (
        <div className="tf-content-loading">
          <span className="live-dot" />
          HyperCLOVA X가 초안을 쓰고 있어요...
        </div>
      )}

      {!loading && error && (
        <div className="tf-content-error">
          <p>{error}</p>

          <button
            type="button"
            className="tf-btn tf-btn-secondary"
            onClick={onRetry}
          >
            다시 시도
          </button>
        </div>
      )}

      {!loading && content && (
        <div className="tf-content-sections">
          <section className="tf-content-block">
            <div className="tf-content-head">
              <strong>① 블로그·브런치 목차</strong>
              <CopyButton text={blogToText(content)} />
            </div>

            <h3>{content.blog.title}</h3>

            <ol>
              {content.blog.outline.map((line, index) => (
                <li key={index}>{line.replace(/^\d+\.\s*/, "")}</li>
              ))}
            </ol>
          </section>

          <section className="tf-content-block">
            <div className="tf-content-head">
              <strong>② 인스타 릴스 30초 대본</strong>
              <CopyButton text={reelsToText(content)} />
            </div>

            {content.reels.hook && (
              <p className="tf-content-hook">
                “{content.reels.hook}”
              </p>
            )}

            <div className="tf-scenes">
              {content.reels.scenes.map((scene, index) => (
                <div key={index} className="tf-scene">
                  <span>{scene.time}</span>
                  <div>
                    {scene.visual && <small>{scene.visual}</small>}
                    <p>{scene.script}</p>
                  </div>
                </div>
              ))}
            </div>

            {content.reels.cta && (
              <p className="tf-content-cta">CTA · {content.reels.cta}</p>
            )}
          </section>

          <section className="tf-content-block">
            <div className="tf-content-head">
              <strong>③ 메타 광고 카피 {content.adCopies.length}종</strong>
            </div>

            <div className="tf-ads">
              {content.adCopies.map((copy, index) => (
                <div key={index} className="tf-ad">
                  <div>
                    <b>{copy.hook}</b>
                    <p>{copy.body}</p>
                    {copy.cta && <small>[{copy.cta}]</small>}
                  </div>
                  <CopyButton text={adToText(copy)} />
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </Drawer>
  );
}
