import type { ProductSleeve, ProductSleeveItem } from "@/lib/types/product";

/**
 * 管理画面の「対応スリーブ」欄の入力値と、保存値（ProductSleeve）・API 送信値との変換。
 * 部品（"use client"）から切り離し、設計ツール由来の値を消さないことをテストで確かめる。
 */

/** 対応スリーブの入力値（テキスト欄のため文字列で持つ） */
export interface SleeveForm {
  name: string;
  maker: string;
  widthMm: string;
  heightMm: string;
  thicknessMm: string;
  count: string;
  discount: string;
  /**
   * 設計ツールから登録した画像とほかの対応スリーブ。この画面では編集せず、保存時にそのまま送る
   * (管理画面で保存しても消えないように)。
   */
  images: string[];
  alternatives: ProductSleeveItem[];
  /**
   * 編集を始めた時点で登録済みだった対応スリーブの名前（未登録なら null）。API には送らない。
   * 名前だけが登録されたスリーブで名前を空にした場合も、明示的な解除と区別するために持つ（#462）。
   * 「対応スリーブの登録を外す」で emptySleeveForm() に戻すと null になり、解除として保存できる。
   */
  registeredName: string | null;
}

/** テキスト欄で編集する項目（配列の images / alternatives は含まない） */
export type SleeveTextKey = {
  [K in keyof SleeveForm]: SleeveForm[K] extends string ? K : never;
}[keyof SleeveForm];

/**
 * API へ送る値。数値欄は、数値にならない入力をそのまま文字列で送る（API の検証メッセージを
 * 表示させるため）ので、スキーマの入力型より広い。
 */
export interface SleevePayload {
  name: string;
  maker: string | null;
  widthMm: number | string | null;
  heightMm: number | string | null;
  thicknessMm: number | string | null;
  count: number | string | null;
  discount: number | string | null;
  images: string[];
  alternatives: ProductSleeveItem[];
}

export const emptySleeveForm = (): SleeveForm => ({
  name: "",
  maker: "",
  widthMm: "",
  heightMm: "",
  thicknessMm: "",
  count: "",
  discount: "",
  images: [],
  alternatives: [],
  registeredName: null,
});

const text = (value: number | string | null) => (value === null ? "" : String(value));

export const toSleeveForm = (sleeve: ProductSleeve | null): SleeveForm =>
  sleeve
    ? {
        name: sleeve.name,
        maker: text(sleeve.maker),
        widthMm: text(sleeve.widthMm),
        heightMm: text(sleeve.heightMm),
        thicknessMm: text(sleeve.thicknessMm),
        count: text(sleeve.count),
        discount: text(sleeve.discount),
        images: sleeve.images,
        alternatives: sleeve.alternatives,
        registeredName: sleeve.name,
      }
    : emptySleeveForm();

// 空欄は未設定（null）。数値にならない入力はそのまま送り、API の検証メッセージを表示させる
// （JSON 化すると NaN が null に化けて、誤入力が黙って消えるのを避ける）。
export const numberOrNull = (value: string): number | string | null => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isNaN(parsed) ? trimmed : parsed;
};

/** 名前以外のテキスト欄（メーカー・寸法・枚数・値引き額） */
const DETAIL_KEYS = ["maker", "widthMm", "heightMm", "thicknessMm", "count", "discount"] as const;

/**
 * 対応スリーブ欄に何か入っているか、登録済みか（名前・テキスト欄・設計ツール由来の画像・
 * ほかの対応スリーブ・編集前の登録）。「対応スリーブの登録を外す」を出す条件。
 */
export const hasSleeveContent = (form: SleeveForm): boolean =>
  form.registeredName !== null ||
  Boolean(form.name.trim()) ||
  DETAIL_KEYS.some((key) => form[key].trim()) ||
  form.images.length > 0 ||
  form.alternatives.length > 0;

/**
 * スリーブ名が空なのに、ほかの入力や設計ツール由来の画像・ほかの対応スリーブが残っていれば、
 * 保存すると登録ごと消える（toSleevePayload が null を送る）ので、消える対象を示す文言を返す（#462）。
 * 名前の消し忘れ・空白だけの入力と、登録を外す操作を区別するため、外すときは
 * 「対応スリーブの登録を外す」で全部を空にしてから保存してもらう。問題なければ null。
 */
export const sleeveRemovalIssue = (form: SleeveForm): string | null => {
  if (form.name.trim()) return null;
  const lost: string[] = [];
  if (form.images.length > 0) lost.push(`スリーブの画像 ${form.images.length} 枚`);
  if (form.alternatives.length > 0) {
    const names = form.alternatives.map((alt) => alt.name).join("、");
    lost.push(`ほかの対応スリーブ ${form.alternatives.length} 種類（${names}）`);
  }
  if (DETAIL_KEYS.some((key) => form[key].trim())) lost.push("メーカー・寸法・枚数・値引き額の入力");
  // 名前だけが登録されていた場合も、明示的に外していなければ止める。
  if (lost.length === 0 && form.registeredName !== null) lost.push(`登録済みの対応スリーブ「${form.registeredName}」`);
  if (lost.length === 0) return null;
  return (
    `対応スリーブの名前が空のため保存していません。このまま保存すると、${lost.join("・")}も消えます。` +
    "残す場合はスリーブ名を入力してください。登録ごと外す場合は「対応スリーブの登録を外す」を押してから保存してください。"
  );
};

/**
 * API へ送る値。名前が空なら対応スリーブの登録を消す（null）。
 * 画面から保存するときは、先に sleeveRemovalIssue で意図しない消去でないかを確かめる（#462）。
 */
export const toSleevePayload = (form: SleeveForm): SleevePayload | null =>
  form.name.trim()
    ? {
        name: form.name.trim(),
        maker: form.maker.trim() || null,
        widthMm: numberOrNull(form.widthMm),
        heightMm: numberOrNull(form.heightMm),
        thicknessMm: numberOrNull(form.thicknessMm),
        count: numberOrNull(form.count),
        discount: numberOrNull(form.discount),
        images: form.images,
        alternatives: form.alternatives,
      }
    : null;
