// お問い合わせフォームの本文を組み立てる処理（#465）。
// 商品・作品からの引き継ぎとテンプレートの挿入は、入力済みの本文を置き換えずに追記する。

import { apiJson } from "@/lib/api-client";

/** 引き継ぐ対象名の上限（URL パラメータは任意の長さになりうる） */
const TARGET_MAX_LENGTH = 200;

export const CUSTOM_TEMPLATE_HEADING = "【カスタム対応のご相談】";

export const CUSTOM_TEMPLATE = [
  CUSTOM_TEMPLATE_HEADING,
  "",
  "飾りたいカード: （例: Topps, ポケカ, 写真）",
  "ケースの外形: （例: 96×71mm）",
  "枚数: （例: 縦4 × 横4）",
  "カードの間隔: （例: 5mm）",
  "外形余白: （例: 10mm）",
  "取り付け穴のサイズ: （例: Φ7）",
  "",
  "その他ご要望:",
  "",
].join("\n");

/**
 * URL の `?display=`（ギャラリーの作品）/ `?product=`（商品）から本文の書き出しを作る。
 * 両方あれば作品を優先する（従来どおり）。どちらもなければ null。
 * textarea へのプレーンテキストなので HTML エスケープはしない（送信時にサーバー側でサニタイズする）。
 */
export function buildInquiryPrefill(params: {
  display?: string | null;
  product?: string | null;
}): string | null {
  const display = params.display?.trim();
  const product = params.product?.trim();
  if (display) {
    return `【ギャラリー掲載ディスプレイについてのお問い合わせ】\n対象作品: ${display.slice(0, TARGET_MAX_LENGTH)}\n\n`;
  }
  if (product) {
    return `【商品購入のお問い合わせ】\n商品名: ${product.slice(0, TARGET_MAX_LENGTH)}\n\n`;
  }
  return null;
}

/**
 * 引き継ぎの書き出しを本文に入れる。空欄ならそのまま入れ、すでに同じ書き出しを含んでいれば変えない
 * （画面の再描画やパラメータの再評価で、書きかけの本文を消したり二重に入れたりしない）。
 * 本文がほかの内容で埋まっていれば先頭に足す。
 */
export function applyInquiryPrefill(current: string, prefill: string | null): string {
  if (!prefill) return current;
  if (current.trim() === "") return prefill;
  if (current.includes(prefill.trimEnd())) return current;
  return `${prefill}${current}`;
}

/**
 * カスタム対応テンプレートを本文の末尾に足す。空欄ならテンプレートだけにする。
 * すでにテンプレートの見出しがあれば（再度の押下・テンプレートを書き換えた後の押下）何も変えない。
 */
export function appendCustomTemplate(current: string): string {
  if (current.includes(CUSTOM_TEMPLATE_HEADING)) return current;
  if (current.trim() === "") return CUSTOM_TEMPLATE;
  return `${current.trimEnd()}\n\n${CUSTOM_TEMPLATE}`;
}

export interface InquiryFormData {
  name: string;
  email: string;
  phone: string;
  inquiry: string;
}

/** 入力値を /api/email へ送る。reCAPTCHA のトークンは同じリクエストに載せてサーバー側で検証する */
export async function sendInquiry(
  formData: InquiryFormData,
  recaptchaToken?: string,
): Promise<boolean> {
  const result = await apiJson<{ success: boolean }>("/api/email", {
    method: "POST",
    body: { ...formData, recaptchaToken },
  });
  return result.success;
}
