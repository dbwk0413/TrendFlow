import { Drawer } from "./Drawer";

type EvidenceDrawerProps = {
  open: boolean;
  onClose: () => void;
  keyword: string;
  articles: Article[];
};

function cleanText(text?: string) {
  if (!text) return "";

  return text
    .replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'");
}

function getArticleUrl(article: Article) {
  return article.originallink || article.link || "";
}

function getHost(article: Article) {
  const url = getArticleUrl(article);

  if (!url) return "기사 출처";

  try {
    return new URL(url).hostname.replace("www.", "");
  } catch {
    return "기사 출처";
  }
}

function formatDate(date?: string) {
  if (!date) return "";

  const parsed = new Date(date);

  if (Number.isNaN(parsed.getTime())) {
    return date;
  }

  return parsed.toLocaleDateString("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function EvidenceDrawer({
  open,
  onClose,
  keyword,
  articles,
}: EvidenceDrawerProps) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      labelledBy="tf-evidence-title"
    >
      <p className="eyebrow">EVIDENCE</p>

      <h2
        id="tf-evidence-title"
        className="tf-drawer-title"
      >
        근거 기사 {articles.length}건
      </h2>

      <p className="tf-drawer-desc">
        <b>{keyword}</b> 관심사는 아래 NAVER
        뉴스 기사에서 추출했어요. 제목과
        요약은 기사 원문 그대로이고, 링크로
        직접 확인할 수 있어요.
      </p>

      <ol className="tf-evidence-list">
        {articles.length === 0 && (
          <li className="tf-evidence-empty">
            연결된 근거 기사가 없습니다.
          </li>
        )}

        {articles.map((article, index) => {
          const url = getArticleUrl(article);

          return (
            <li
              key={article.id ?? `${article.title}-${index}`}
              className="tf-evidence-item"
            >
              <span className="tf-evidence-num">
                {index + 1}
              </span>

              <div>
                <strong>
                  {cleanText(article.title)}
                </strong>

                {article.description && (
                  <p>
                    {cleanText(article.description)}
                  </p>
                )}

                <div className="tf-evidence-meta">
                  <small>
                    {getHost(article)}
                    {article.pubDate
                      ? ` · ${formatDate(article.pubDate)}`
                      : ""}
                  </small>

                  {url && (
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      원문 보기 ↗
                    </a>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </Drawer>
  );
}
