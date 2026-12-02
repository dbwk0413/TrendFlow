import { useCallback, useEffect, useState } from "react";

/*
 * 롱테일 바구니
 *
 * 탐색하면서 고른 키워드를 모아 두는 목록입니다.
 * 이 브라우저에만 저장됩니다(localStorage). 기기 간 동기화는 하지 않습니다.
 */

export type BasketItem = {
  keyword: string;
  /* 어떤 경로에서 담았는지. 예) ["생성형 AI", "AI 에이전트 업무 자동화"] */
  path: string[];
  addedAt: number;
};

export const BASKET_LIMIT = 30;

const STORAGE_PREFIX = "trendflow:basket:";

function normalize(keyword: string) {
  return keyword.replace(/\s+/g, " ").trim();
}

function load(key: string): BasketItem[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];

    return Array.isArray(parsed)
      ? parsed.filter(
          (item) => item && typeof item.keyword === "string"
        )
      : [];
  } catch {
    return [];
  }
}

function save(key: string, items: BasketItem[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
  } catch {
    /* 저장 공간 부족·시크릿 모드 등은 무시 (메모리에는 유지) */
  }
}

export function useBasket(userId: string | null) {
  const storageKey = `${STORAGE_PREFIX}${userId ?? "guest"}`;

  const [items, setItems] = useState<BasketItem[]>(() =>
    typeof window === "undefined" ? [] : load(storageKey)
  );

  /* 로그인 등으로 사용자가 바뀌면 그 사용자의 바구니로 교체 */
  useEffect(() => {
    setItems(load(storageKey));
  }, [storageKey]);

  const update = useCallback(
    (next: (current: BasketItem[]) => BasketItem[]) => {
      setItems((current) => {
        const result = next(current);
        save(storageKey, result);
        return result;
      });
    },
    [storageKey]
  );

  const has = useCallback(
    (keyword: string) =>
      items.some((item) => item.keyword === normalize(keyword)),
    [items]
  );

  /* 담기. 이미 있으면 false, 가득 차면 "full" */
  const add = useCallback(
    (keyword: string, path: string[]): true | false | "full" => {
      const value = normalize(keyword);

      if (!value || items.some((item) => item.keyword === value)) {
        return false;
      }

      if (items.length >= BASKET_LIMIT) {
        return "full";
      }

      update((current) => [
        ...current,
        { keyword: value, path, addedAt: Date.now() },
      ]);

      return true;
    },
    [items, update]
  );

  const remove = useCallback(
    (keyword: string) => {
      update((current) =>
        current.filter((item) => item.keyword !== normalize(keyword))
      );
    },
    [update]
  );

  const clear = useCallback(() => {
    update(() => []);
  }, [update]);

  return { items, has, add, remove, clear };
}
