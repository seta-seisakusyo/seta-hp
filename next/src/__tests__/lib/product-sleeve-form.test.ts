import { describe, expect, it } from "vitest";
import {
  emptySleeveForm,
  hasSleeveContent,
  numberOrNull,
  sleeveRemovalIssue,
  toSleeveForm,
  toSleevePayload,
  type SleeveForm,
} from "@/lib/product-sleeve-form";
import { parseProductSleeve, type ProductSleeve } from "@/lib/types/product";
import { productSleeveSchema } from "@/lib/validation";

const designerSleeve: ProductSleeve = {
  name: "フルプロテクトスリーブ",
  maker: "メーカーA",
  widthMm: 66.5,
  heightMm: 92,
  thicknessMm: 0.1,
  count: 2,
  discount: 300,
  images: ["/uploads/sleeve-main.webp", "/uploads/sleeve-back.webp"],
  alternatives: [
    {
      name: "スモールスリーブ",
      maker: null,
      widthMm: 64,
      heightMm: 89,
      thicknessMm: null,
      images: ["/uploads/alt.webp"],
    },
  ],
};

describe("toSleeveForm", () => {
  it("未登録なら空のフォームにする", () => {
    expect(toSleeveForm(null)).toEqual(emptySleeveForm());
  });

  it("数値は文字列に、null は空欄にする", () => {
    const form = toSleeveForm({ ...designerSleeve, maker: null, thicknessMm: null, count: null });
    expect(form).toMatchObject({
      maker: "",
      widthMm: "66.5",
      heightMm: "92",
      thicknessMm: "",
      count: "",
      discount: "300",
    });
  });
});

// スリーブ名の消し忘れで、画面が「保存しても残る」と案内した画像などを黙って消さない（#462）。
describe("sleeveRemovalIssue", () => {
  it("新規で全欄未入力ならそのまま保存できる（対応スリーブなし）", () => {
    expect(hasSleeveContent(emptySleeveForm())).toBe(false);
    expect(sleeveRemovalIssue(emptySleeveForm())).toBeNull();
    expect(toSleevePayload(emptySleeveForm())).toBeNull();
  });

  it("名前があれば止めない", () => {
    expect(sleeveRemovalIssue(toSleeveForm(designerSleeve))).toBeNull();
  });

  it("設計ツール由来のデータで名前だけを空（空白のみを含む）にしたら、消える画像・ほかの対応スリーブ・入力を示して止める", () => {
    for (const name of ["", "   "]) {
      const issue = sleeveRemovalIssue({ ...toSleeveForm(designerSleeve), name });
      expect(issue).toContain("スリーブの画像 2 枚");
      expect(issue).toContain("ほかの対応スリーブ 1 種類（スモールスリーブ）");
      expect(issue).toContain("メーカー・寸法・枚数・値引き額の入力");
      expect(issue).toContain("対応スリーブの登録を外す");
    }
  });

  it("商品画像と共有しているスリーブ画像も、消える対象として数える", () => {
    const shared = { ...designerSleeve, images: ["/uploads/product-main.webp"], alternatives: [] };
    const form = { ...toSleeveForm(shared), name: "", maker: "", widthMm: "", heightMm: "", thicknessMm: "", count: "", discount: "" };
    expect(sleeveRemovalIssue(form)).toContain("スリーブの画像 1 枚");
  });

  it("ほかの対応スリーブだけが残っていても止める", () => {
    const form = { ...emptySleeveForm(), alternatives: designerSleeve.alternatives };
    expect(hasSleeveContent(form)).toBe(true);
    expect(sleeveRemovalIssue(form)).toContain("ほかの対応スリーブ 1 種類");
  });

  it("名前を消し忘れてメーカーなどだけが入っていても止める", () => {
    expect(sleeveRemovalIssue({ ...emptySleeveForm(), maker: "河島製作所" })).toContain("メーカー・寸法・枚数・値引き額の入力");
    expect(sleeveRemovalIssue({ ...emptySleeveForm(), discount: " 300 " })).not.toBeNull();
  });

  it("「画像とほかの対応スリーブを外す」だけでは、残った入力があるので止める", () => {
    const form = { ...toSleeveForm(designerSleeve), images: [], alternatives: [], name: "" };
    const issue = sleeveRemovalIssue(form);
    expect(issue).not.toContain("スリーブの画像");
    expect(issue).toContain("メーカー・寸法・枚数・値引き額の入力");
  });

  it("名前だけが登録されたスリーブで名前を空にしても、解除ボタンを出したまま保存を止める", () => {
    const nameOnly: ProductSleeve = {
      name: "フルプロテクトスリーブ", maker: null, widthMm: null, heightMm: null,
      thicknessMm: null, count: null, discount: null, images: [], alternatives: [],
    };
    const form = { ...toSleeveForm(nameOnly), name: "" };
    expect(hasSleeveContent(form)).toBe(true);
    expect(sleeveRemovalIssue(form)).toContain("登録済みの対応スリーブ「フルプロテクトスリーブ」");
    expect(sleeveRemovalIssue({ ...form, name: "  " })).not.toBeNull();
  });

  it("「対応スリーブの登録を外す」の後に新しい名前を入れれば、そのまま保存できる", () => {
    const replaced = { ...emptySleeveForm(), name: "新しいスリーブ" };
    expect(sleeveRemovalIssue(replaced)).toBeNull();
    expect(toSleevePayload(replaced)).toMatchObject({ name: "新しいスリーブ", images: [], alternatives: [] });
  });

  it("編集前の登録の有無は API に送らない", () => {
    expect(toSleevePayload(toSleeveForm(designerSleeve))).not.toHaveProperty("registeredName");
  });

  it("「対応スリーブの登録を外す」で全部を空にすれば、登録を消す null を送れる", () => {
    const cleared = emptySleeveForm();
    expect(sleeveRemovalIssue(cleared)).toBeNull();
    expect(toSleevePayload(cleared)).toBeNull();
  });
});

describe("toSleevePayload", () => {
  // 画面からの保存では先に sleeveRemovalIssue で止めるので、ここに来るのは全部空のとき（#462）。
  it("名前が空（空白のみを含む）なら登録を消す null を送る", () => {
    expect(toSleevePayload(emptySleeveForm())).toBeNull();
    expect(toSleevePayload({ ...toSleeveForm(designerSleeve), name: "   " })).toBeNull();
  });

  it("空欄の数値・メーカーは null、前後の空白は除いて送る", () => {
    const form: SleeveForm = {
      ...emptySleeveForm(),
      name: "  スリーブ  ",
      maker: "  ",
      widthMm: " 66 ",
      heightMm: "",
      thicknessMm: "   ",
      count: "1",
      discount: "0",
    };
    expect(toSleevePayload(form)).toEqual({
      name: "スリーブ",
      maker: null,
      widthMm: 66,
      heightMm: null,
      thicknessMm: null,
      count: 1,
      discount: 0,
      images: [],
      alternatives: [],
    });
  });

  it("数値にならない入力は文字列のまま送り、API の検証で弾かせる", () => {
    expect(numberOrNull("abc")).toBe("abc");
    const payload = toSleevePayload({ ...emptySleeveForm(), name: "スリーブ", widthMm: "6x" });
    expect(payload?.widthMm).toBe("6x");
    expect(productSleeveSchema.safeParse(payload).success).toBe(false);
  });

  it("管理画面で文字欄を編集しても、設計ツール由来の画像とほかの対応スリーブを残す", () => {
    const form = toSleeveForm(designerSleeve);
    const edited: SleeveForm = { ...form, name: "名前を変更", discount: "500" };
    const payload = toSleevePayload(edited);
    expect(payload?.images).toEqual(designerSleeve.images);
    expect(payload?.alternatives).toEqual(designerSleeve.alternatives);
    expect(payload).toMatchObject({ name: "名前を変更", discount: 500 });
  });
});

describe("往復", () => {
  it("保存値 → フォーム → 送信値 → 保存値で内容が変わらない", () => {
    const payload = toSleevePayload(toSleeveForm(designerSleeve));
    expect(payload).toEqual(designerSleeve);
    expect(parseProductSleeve(payload)).toEqual(designerSleeve);
  });

  it("送信値は API のスキーマを通る", () => {
    const payload = toSleevePayload(toSleeveForm(designerSleeve));
    expect(productSleeveSchema.safeParse(payload).success).toBe(true);
  });
});
