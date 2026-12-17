"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { apiJson } from "@/lib/api-client";
import { X_POST_MAX_LENGTH, xWeightedLength } from "@/lib/x-constants";

export interface XPostResponse {
  postId?: string;
  url?: string;
}

export interface UploadState {
  uploading: boolean;
  error: string | null;
}

/** 本文にURLが含まれるか。X API は URL入り投稿だけ課金が13倍（$0.015 → $0.20）になる。 */
const URL_PATTERN = /https?:\/\/\S+/i;

/**
 * X 投稿フォームの状態と送信の判断（#461）。
 *
 * 投稿は即時公開で取り消せないため、画面に見えている内容と送る内容を必ず一致させる。
 * - 画像のアップロード中は投稿できない（押した時点の配列に新しい画像が入らないため）
 * - 投稿中は本文・画像を変えられない（送った内容と画面がずれるため）
 * - 直近のアップロードが一部・全部失敗していたら、添付される枚数を確認してから投稿する
 * - 画像なしの本文だけの投稿は、失敗がなければそのまま送れる
 */
export function useXPostForm() {
  const [text, setTextState] = useState("");
  const [images, setImagesState] = useState<string[]>([]);
  const [upload, setUpload] = useState<UploadState>({ uploading: false, error: null });
  const [posting, setPosting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [posted, setPosted] = useState<XPostResponse | null>(null);
  // 投稿に成功したら画像欄を作り直し、前回のアップロードのエラー表示を残さない。
  const [uploaderKey, setUploaderKey] = useState(0);
  // 連打は state の反映前に2回目が来るので、ref で即座に止める。
  const postingRef = useRef(false);

  // X と同じ数え方（日本語・絵文字は2、URL は23）で残りを出す。
  const remaining = useMemo(() => X_POST_MAX_LENGTH - xWeightedLength(text), [text]);
  const tooLong = remaining < 0;
  const isEmpty = text.trim().length === 0;
  const containsUrl = useMemo(() => URL_PATTERN.test(text), [text]);
  const canPost = !posting && !upload.uploading && !isEmpty && !tooLong;

  const setText = useCallback((value: string) => {
    if (postingRef.current) return;
    setTextState(value);
  }, []);

  const setImages = useCallback((value: string[]) => {
    if (postingRef.current) return;
    setImagesState(value);
  }, []);

  const onUploadStateChange = useCallback((state: UploadState) => setUpload(state), []);

  const send = async (imageUrls: string[]) => {
    if (postingRef.current) return;
    postingRef.current = true;
    setPosting(true);
    setConfirmOpen(false);
    setError(null);
    setPosted(null);
    try {
      const result = await apiJson<XPostResponse>("/api/x/post", {
        method: "POST",
        body: { text, imageUrls },
      });
      setPosted(result);
      setTextState("");
      setImagesState([]);
      setUpload((current) => ({ ...current, error: null }));
      setUploaderKey((key) => key + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "投稿に失敗しました");
    } finally {
      postingRef.current = false;
      setPosting(false);
    }
  };

  /** 「X に投稿」。アップロードの失敗が残っていれば、送る前に確認を挟む。 */
  const requestPost = async () => {
    if (!canPost || postingRef.current) return;
    if (upload.error) {
      setConfirmOpen(true);
      return;
    }
    await send(images);
  };

  /** 確認ダイアログで「この内容で投稿」。確認後にアップロードが始まっていたら送らない。 */
  const confirmPost = async () => {
    if (!canPost) {
      setConfirmOpen(false);
      return;
    }
    await send(images);
  };

  return {
    text,
    setText,
    images,
    setImages,
    onUploadStateChange,
    uploaderKey,
    uploadError: upload.error,
    uploading: upload.uploading,
    posting,
    error,
    clearError: () => setError(null),
    posted,
    clearPosted: () => setPosted(null),
    remaining,
    tooLong,
    containsUrl,
    canPost,
    requestPost,
    confirmOpen,
    confirmPost,
    cancelConfirm: () => setConfirmOpen(false),
  };
}
