import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangeEvent } from "react";
import { createHookRunner, settle } from "../helpers/hooks.mjs";

// X 投稿フォーム（#461）。送信は apiJson のモックで受けるだけで、外部には何も送らない。
const state = vi.hoisted(() => ({
  runner: null as ReturnType<typeof createHookRunner> | null,
  apiJson: vi.fn(),
  uploadImage: vi.fn(),
}));
vi.mock("react", () => ({
  useState: (...args: Parameters<ReturnType<typeof createHookRunner>["react"]["useState"]>) => state.runner!.react.useState(...args),
  useRef: (...args: Parameters<ReturnType<typeof createHookRunner>["react"]["useRef"]>) => state.runner!.react.useRef(...args),
  useCallback: (...args: Parameters<ReturnType<typeof createHookRunner>["react"]["useCallback"]>) => state.runner!.react.useCallback(...args),
  useMemo: (...args: Parameters<ReturnType<typeof createHookRunner>["react"]["useMemo"]>) => state.runner!.react.useMemo(...args),
}));
vi.mock("@/lib/api-client", () => ({ apiJson: state.apiJson, uploadImage: state.uploadImage }));

import { useXPostForm } from "@/app/x-post/useXPostForm";
import { useImageUpload } from "@/lib/hooks/useImageUpload";

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};

beforeEach(() => {
  state.runner = createHookRunner();
  state.apiJson.mockReset();
  state.uploadImage.mockReset();
});

describe("useXPostForm", () => {
  const render = () => state.runner!.render(() => useXPostForm());

  it("画像のアップロード中は投稿せず、終わってから表示中の画像で送る", async () => {
    state.apiJson.mockResolvedValue({ url: "https://x.com/i/1" });
    let form = render();
    form.setText("新作です");
    form.onUploadStateChange({ uploading: true, error: null });
    form = render();
    expect(form.canPost).toBe(false);
    await form.requestPost();
    expect(state.apiJson).not.toHaveBeenCalled();

    form.setImages(["/uploads/a.webp"]);
    form.onUploadStateChange({ uploading: false, error: null });
    form = render();
    expect(form.canPost).toBe(true);
    await form.requestPost();
    expect(state.apiJson).toHaveBeenCalledExactlyOnceWith("/api/x/post", {
      method: "POST",
      body: { text: "新作です", imageUrls: ["/uploads/a.webp"] },
    });
  });

  it("投稿中は連打・本文と画像の変更を受け付けず、成功したら空に戻す", async () => {
    const pending = deferred<{ url: string }>();
    state.apiJson.mockReturnValue(pending.promise);
    let form = render();
    form.setText("本文");
    form.setImages(["/uploads/a.webp"]);
    form = render();
    const first = form.requestPost();
    await form.requestPost();
    form.setText("書き換え");
    form.setImages(["/uploads/b.webp"]);
    form = render();
    expect(form.posting).toBe(true);
    expect(form.canPost).toBe(false);
    expect(form.text).toBe("本文");
    expect(form.images).toEqual(["/uploads/a.webp"]);
    expect(state.apiJson).toHaveBeenCalledTimes(1);

    const keyBefore = form.uploaderKey;
    pending.resolve({ url: "https://x.com/i/2" });
    await first;
    form = render();
    expect(form.posting).toBe(false);
    expect(form.text).toBe("");
    expect(form.images).toEqual([]);
    expect(form.posted).toEqual({ url: "https://x.com/i/2" });
    expect(form.uploaderKey).toBe(keyBefore + 1);
  });

  it("アップロードの一部失敗後は確認を挟み、確認したら表示中の画像だけを送る", async () => {
    state.apiJson.mockResolvedValue({});
    let form = render();
    form.setText("本文");
    form.setImages(["/uploads/ok.webp"]);
    form.onUploadStateChange({ uploading: false, error: "b.png のアップロードに失敗しました" });
    form = render();
    await form.requestPost();
    form = render();
    expect(form.confirmOpen).toBe(true);
    expect(state.apiJson).not.toHaveBeenCalled();

    form.cancelConfirm();
    form = render();
    expect(form.confirmOpen).toBe(false);
    expect(form.images).toEqual(["/uploads/ok.webp"]);

    await form.requestPost();
    form = render();
    await form.confirmPost();
    expect(state.apiJson).toHaveBeenCalledExactlyOnceWith("/api/x/post", {
      method: "POST",
      body: { text: "本文", imageUrls: ["/uploads/ok.webp"] },
    });
    form = render();
    expect(form.confirmOpen).toBe(false);
    expect(form.uploadError).toBeNull();
  });

  it("確認中に新しいアップロードが始まったら送らない", async () => {
    let form = render();
    form.setText("本文");
    form.onUploadStateChange({ uploading: false, error: "失敗" });
    form = render();
    await form.requestPost();
    form.onUploadStateChange({ uploading: true, error: null });
    form = render();
    await form.confirmPost();
    expect(state.apiJson).not.toHaveBeenCalled();
    expect(render().confirmOpen).toBe(false);
  });

  it("画像なしの本文だけの投稿は確認なしで送れる。空・文字数超過は送らない", async () => {
    state.apiJson.mockResolvedValue({});
    let form = render();
    await form.requestPost();
    form.setText("あ".repeat(141));
    form = render();
    expect(form.tooLong).toBe(true);
    await form.requestPost();
    expect(state.apiJson).not.toHaveBeenCalled();

    form.setText("本文だけ");
    form = render();
    await form.requestPost();
    expect(state.apiJson).toHaveBeenCalledExactlyOnceWith("/api/x/post", {
      method: "POST",
      body: { text: "本文だけ", imageUrls: [] },
    });
    expect(render().confirmOpen).toBe(false);
  });

  it("投稿に失敗したら入力を残してエラーを出す", async () => {
    state.apiJson.mockRejectedValue(new Error("X API エラー"));
    let form = render();
    form.setText("本文");
    form.setImages(["/uploads/a.webp"]);
    form = render();
    await form.requestPost();
    form = render();
    expect(form.error).toBe("X API エラー");
    expect(form.text).toBe("本文");
    expect(form.images).toEqual(["/uploads/a.webp"]);
    expect(form.posting).toBe(false);
  });
});

describe("useImageUpload", () => {
  const fileEvent = (names: string[]) => {
    const target = { files: names.map((name) => ({ name })), value: "selected" };
    return { event: { target } as unknown as ChangeEvent<HTMLInputElement>, target };
  };

  it("完了時は選択時点ではなく最新の onUploaded に渡す（投稿後の初期化に古い画像を戻さない）", async () => {
    const pending = deferred<string>();
    state.uploadImage.mockReturnValue(pending.promise);
    const stale = vi.fn();
    const latest = vi.fn();
    let upload = state.runner!.render(() => useImageUpload({ currentCount: 1, maxFiles: 4, onUploaded: stale }));
    const { event, target } = fileEvent(["a.png"]);
    const running = upload.handleFileSelect(event);
    upload = state.runner!.render(() => useImageUpload({ currentCount: 0, maxFiles: 4, onUploaded: latest }));
    expect(upload.uploading).toBe(true);

    pending.resolve("/uploads/a.webp");
    await running;
    expect(stale).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledExactlyOnceWith(["/uploads/a.webp"]);
    upload = state.runner!.render(() => useImageUpload({ currentCount: 1, maxFiles: 4, onUploaded: latest }));
    expect(upload.uploading).toBe(false);
    expect(target.value).toBe("");
  });

  it("途中で失敗したら成功分だけを渡し、失敗を公開する", async () => {
    state.uploadImage
      .mockResolvedValueOnce("/uploads/a.webp")
      .mockRejectedValueOnce(new Error("b.png のアップロードに失敗しました"));
    const onUploaded = vi.fn();
    const render = () => state.runner!.render(() => useImageUpload({ currentCount: 0, maxFiles: 4, onUploaded }));
    await render().handleFileSelect(fileEvent(["a.png", "b.png", "c.png"]).event);
    await settle();
    expect(state.uploadImage).toHaveBeenCalledTimes(2);
    expect(onUploaded).toHaveBeenCalledExactlyOnceWith(["/uploads/a.webp"]);
    const upload = render();
    expect(upload.error).toBe("b.png のアップロードに失敗しました");
    expect(upload.uploading).toBe(false);
  });

  it("全部失敗したら onUploaded を呼ばない", async () => {
    state.uploadImage.mockRejectedValue(new Error("失敗"));
    const onUploaded = vi.fn();
    const render = () => state.runner!.render(() => useImageUpload({ currentCount: 0, maxFiles: 4, onUploaded }));
    await render().handleFileSelect(fileEvent(["a.png"]).event);
    expect(onUploaded).not.toHaveBeenCalled();
    expect(render().error).toBe("失敗");
  });
});
