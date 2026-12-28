"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiJson, isAbortError, isRateLimitedError, RATE_LIMITED_MESSAGE } from "@/lib/api-client";

interface UseCrudResourceOptions {
  /** 書き込み先エンドポイント（POST/PUT/DELETE） */
  endpoint: string;
  /** 一覧取得URL（省略時は endpoint） */
  listUrl?: string;
  /** 一覧レスポンス内の配列キー（例: "products"） */
  listKey: string;
  /** リソース表示名（エラーメッセージ用。例: "商品"） */
  label: string;
  /** APIから1ページごとに取得する件数 */
  pageSize?: number;
}

interface PaginatedResourceResponse {
  [key: string]: unknown;
  total?: number;
}

/** 保存・削除の結果。失敗時は画面（開いているダイアログ）に出す文言を持つ。 */
export type ActionResult = { ok: true } | { ok: false; message: string };

/** 編集中にほかで更新されていて、API が上書きを止めた（409）か。 */
const isConflictError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "status" in error && error.status === 409;

const failureMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/**
 * 管理画面CRUDの共通フック。
 * ProductManagement / GalleryManagement / NewsManagement / InquiryManagement で
 * 重複していた fetch・保存・削除・再取得の定型を一元化する。
 *
 * - `loading` は初回の読み込み中だけ true（まだ表示する行がない）。
 * - `refreshing` は保存・削除・ページ送り後の再取得中。行は残したまま進行表示だけ出す。
 * - `pagination.page` は表示中の行のページ。移動先の取得に成功するまで変えないので、失敗しても
 *   行とページ番号は食い違わない（#469）。`retry` は失敗したページを取り直す。
 * - 保存・削除の失敗は `{ ok: false, message }` で返し、呼び出し側のダイアログ内に表示する。
 */
export function useCrudResource<T extends { id: number }, Payload extends object = Record<string, unknown>>({
  endpoint,
  listUrl,
  listKey,
  label,
  pageSize = 50,
}: UseCrudResourceOptions) {
  const [items, setItems] = useState<T[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [page, setPage] = useState(1);
  const [requestedPage, setRequestedPage] = useState(1);
  const [total, setTotal] = useState(0);
  // 保存・削除の完了時など、描画をまたいだ処理からも最新のページを見るための控え
  const pageRef = useRef(1);
  const requestedPageRef = useRef(1);
  const refreshNoticeRef = useRef<string | undefined>(undefined);
  const requestControllerRef = useRef<AbortController | null>(null);

  /** 指定ページを取得し、成功したときだけ行とページ番号を一緒に差し替える。前の取得は中断する。 */
  const fetchPage = useCallback(async (targetPage: number): Promise<void> => {
    requestControllerRef.current?.abort();
    const controller = new AbortController();
    requestControllerRef.current = controller;
    requestedPageRef.current = targetPage;
    setRequestedPage(targetPage);
    setFetching(true);
    setError(null);

    try {
      const baseUrl = listUrl ?? endpoint;
      const separator = baseUrl.includes("?") ? "&" : "?";
      const data = await apiJson<PaginatedResourceResponse>(
        `${baseUrl}${separator}page=${targetPage}&limit=${pageSize}`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;

      const list = data[listKey];
      const nextItems = Array.isArray(list) ? (list as T[]) : [];
      const nextTotal = typeof data.total === "number" ? data.total : nextItems.length;
      const lastPage = Math.max(1, Math.ceil(nextTotal / pageSize));

      setTotal(nextTotal);
      if (targetPage > lastPage) {
        // 末尾の削除などでページが減った。残っている最後のページを取り直す。
        await fetchPage(lastPage);
        return;
      }
      refreshNoticeRef.current = undefined;
      pageRef.current = targetPage;
      setPage(targetPage);
      setItems(nextItems);
    } catch (error) {
      if (!controller.signal.aborted && !isAbortError(error)) {
        console.error(`${label}一覧の取得に失敗:`, error);
        const prefix = refreshNoticeRef.current ? `${refreshNoticeRef.current}。` : "";
        const target = targetPage === pageRef.current ? `${label}一覧` : `${label}一覧の${targetPage}ページ目`;
        // レート制限（429）は理由が分かるよう専用の案内にする（#338）
        setError(isRateLimitedError(error)
          ? `${prefix}${target}を取得できませんでした。${RATE_LIMITED_MESSAGE}`
          : `${prefix}${target}の取得に失敗しました。再試行してください。`);
      }
    } finally {
      if (requestControllerRef.current === controller) {
        requestControllerRef.current = null;
        setFetching(false);
        setLoaded(true);
      }
    }
  }, [endpoint, listUrl, listKey, label, pageSize]);

  useEffect(() => {
    void fetchPage(requestedPageRef.current);
    return () => requestControllerRef.current?.abort();
  }, [fetchPage]);

  /** 失敗したページ（なければ表示中のページ）を取り直す。 */
  const retry = useCallback(() => fetchPage(requestedPageRef.current), [fetchPage]);

  const goToPage = useCallback((nextPage: number) => {
    refreshNoticeRef.current = undefined;
    void fetchPage(nextPage);
  }, [fetchPage]);

  /** 保存・削除後の再取得。移動の途中ならその移動先を、そうでなければ表示中のページを取り直す。 */
  const refresh = useCallback(
    () => fetchPage(requestControllerRef.current ? requestedPageRef.current : pageRef.current),
    [fetchPage]
  );

  /** 保存（id 指定で更新・省略で作成）。 */
  const save = useCallback(
    async (payload: Payload, id?: number): Promise<ActionResult> => {
      try {
        await apiJson(endpoint, {
          method: id ? "PUT" : "POST",
          body: id ? { id, ...payload } : payload,
        });
      } catch (error) {
        console.error(`${label}の保存に失敗:`, error);
        // 409: 編集中にほかで更新されていた（#460）。入力はダイアログに残したまま、
        // 一覧を最新にして、開き直せば最新の内容から編集できるようにする。
        if (isConflictError(error)) {
          void refresh();
        }
        return { ok: false, message: failureMessage(error, `${label}の保存に失敗しました`) };
      }
      // 保存は成功している。一覧の更新に失敗しても再送信は促さず、一覧側のエラーに成功を添える。
      refreshNoticeRef.current = `${label}を保存しました`;
      await (id ? refresh() : fetchPage(1));
      return { ok: true };
    },
    [endpoint, fetchPage, label, refresh]
  );

  /** 削除。 */
  const remove = useCallback(
    async (id: number): Promise<ActionResult> => {
      try {
        await apiJson(endpoint, { method: "DELETE", body: { id } });
      } catch (error) {
        console.error(`${label}の削除に失敗:`, error);
        return { ok: false, message: failureMessage(error, `${label}の削除に失敗しました`) };
      }
      refreshNoticeRef.current = `${label}を削除しました`;
      // 再取得に失敗しても、消した行を操作できないよう先に取り除く
      setItems((current) => current.filter((item) => item.id !== id));
      await refresh();
      return { ok: true };
    },
    [endpoint, label, refresh]
  );

  return {
    items,
    /** 初回の読み込み中（表示する行がまだない） */
    loading: fetching && !loaded,
    /** 再取得中（行は残して進行表示だけ出す） */
    refreshing: fetching && loaded,
    error,
    retry,
    save,
    remove,
    pagination: {
      /** 表示中の行のページ */
      page,
      /** 取得中の移動先（取得中でなければ page と同じ）。「次へ」の連打はここから数える */
      targetPage: fetching ? requestedPage : page,
      // 末尾の削除後に再取得が失敗しても「2 / 1」にならないよう、表示中のページを下回らせない
      totalPages: Math.max(page, Math.ceil(total / pageSize)),
      onPageChange: goToPage,
    },
  };
}
