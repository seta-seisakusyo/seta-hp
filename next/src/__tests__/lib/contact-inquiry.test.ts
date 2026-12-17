import { beforeEach, describe, expect, it, vi } from "vitest";

// お問い合わせ本文の組み立て（#465）。送信は apiJson のモックで受けるだけで、メールは送らない。
const apiJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-client", () => ({ apiJson }));

import {
  CUSTOM_TEMPLATE,
  CUSTOM_TEMPLATE_HEADING,
  appendCustomTemplate,
  applyInquiryPrefill,
  buildInquiryPrefill,
  sendInquiry,
} from "@/lib/contact-inquiry";

const count = (text: string, part: string) => text.split(part).length - 1;

beforeEach(() => {
  apiJson.mockReset();
});

describe("buildInquiryPrefill", () => {
  it("商品名を書き出しにする", () => {
    expect(buildInquiryPrefill({ product: "MLB 8枚用ディスプレイ" })).toBe(
      "【商品購入のお問い合わせ】\n商品名: MLB 8枚用ディスプレイ\n\n",
    );
  });

  it("作品があれば商品より優先する", () => {
    expect(buildInquiryPrefill({ display: "大谷 2024", product: "X" })).toContain("対象作品: 大谷 2024");
  });

  it("対象名は 200 文字で切り、空や空白だけなら何も入れない", () => {
    expect(buildInquiryPrefill({ product: "あ".repeat(300) })).toContain(`商品名: ${"あ".repeat(200)}\n`);
    expect(buildInquiryPrefill({ product: "   " })).toBeNull();
    expect(buildInquiryPrefill({})).toBeNull();
  });
});

describe("applyInquiryPrefill", () => {
  const prefill = buildInquiryPrefill({ product: "MLB 8枚用" })!;

  it("空欄には書き出しを入れる", () => {
    expect(applyInquiryPrefill("", prefill)).toBe(prefill);
  });

  it("書き出しのあとに書き足した本文は、もう一度適用しても消えない・重ならない", () => {
    const typed = `${prefill}黒の枠で2つ欲しいです。`;
    expect(applyInquiryPrefill(typed, prefill)).toBe(typed);
  });

  it("ほかの内容が先に入っていれば、その前に書き出しを足す", () => {
    expect(applyInquiryPrefill("納期を知りたい", prefill)).toBe(`${prefill}納期を知りたい`);
  });

  it("書き出しがなければ本文を変えない", () => {
    expect(applyInquiryPrefill("そのまま", null)).toBe("そのまま");
  });
});

describe("appendCustomTemplate", () => {
  it("空欄ならテンプレートだけを入れる", () => {
    expect(appendCustomTemplate("")).toBe(CUSTOM_TEMPLATE);
    expect(appendCustomTemplate("  \n")).toBe(CUSTOM_TEMPLATE);
  });

  it("引き継いだ商品名と書きかけの本文を残し、末尾に足す", () => {
    const prefill = buildInquiryPrefill({ product: "MLB 8枚用" })!;
    const typed = `${prefill}黒の枠で2つ欲しいです。\n`;
    const result = appendCustomTemplate(typed);
    expect(result.startsWith(`${prefill}黒の枠で2つ欲しいです。`)).toBe(true);
    expect(result.endsWith(CUSTOM_TEMPLATE)).toBe(true);
    expect(result).toBe(`${typed.trimEnd()}\n\n${CUSTOM_TEMPLATE}`);
  });

  it("もう一度押しても重ならない", () => {
    const once = appendCustomTemplate("相談です");
    expect(appendCustomTemplate(once)).toBe(once);
    expect(count(appendCustomTemplate(once), CUSTOM_TEMPLATE_HEADING)).toBe(1);
  });

  it("テンプレートを書き換えた後に押しても、書き換えた内容を上書きしない", () => {
    const edited = appendCustomTemplate("").replace("（例: 96×71mm）", "100×75mm");
    expect(appendCustomTemplate(edited)).toBe(edited);
  });
});

describe("sendInquiry", () => {
  it("引き継いだ対象名・書き足した本文・テンプレートをまとめて送る", async () => {
    apiJson.mockResolvedValue({ success: true });
    let inquiry = applyInquiryPrefill("", buildInquiryPrefill({ display: "大谷 2024" }));
    inquiry += "同じ構成で白枠にしたい。";
    inquiry = appendCustomTemplate(inquiry);

    const form = { name: "瀬田 太郎", email: "taro@example.com", phone: "", inquiry };
    await expect(sendInquiry(form, "token")).resolves.toBe(true);

    expect(apiJson).toHaveBeenCalledTimes(1);
    const [url, init] = apiJson.mock.calls[0];
    expect(url).toBe("/api/email");
    expect(init.method).toBe("POST");
    expect(init.body).toEqual({ ...form, recaptchaToken: "token" });
    expect(init.body.inquiry).toContain("対象作品: 大谷 2024");
    expect(init.body.inquiry).toContain("同じ構成で白枠にしたい。");
    expect(init.body.inquiry).toContain(CUSTOM_TEMPLATE_HEADING);
  });

  it("サーバーが失敗を返したら false", async () => {
    apiJson.mockResolvedValue({ success: false });
    await expect(sendInquiry({ name: "a", email: "a@example.com", phone: "", inquiry: "x" })).resolves.toBe(false);
  });
});
