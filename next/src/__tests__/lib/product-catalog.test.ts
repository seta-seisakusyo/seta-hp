import { describe, expect, it } from "vitest";
import { applyCatalogFilter, catalogAllHref, parseCatalogFilter } from "@/lib/product-catalog";

// 商品一覧の絞り込み（#466）
const products = [
  { id: 1, category: "card-display", price: 9800 },
  { id: 2, category: "card-display", price: 4800 },
  { id: 3, category: "acrylic", price: 6800 },
];

describe("parseCatalogFilter", () => {
  it("既知の分類は名前付きで返す", () => {
    expect(parseCatalogFilter({ category: "acrylic" })).toEqual({
      category: { value: "acrylic", label: "アクリル製品" },
      unknownCategory: false,
      sort: null,
    });
  });

  it("未知の分類は絞り込まず、その旨を返す", () => {
    const filter = parseCatalogFilter({ category: "unknown" });
    expect(filter.category).toBeNull();
    expect(filter.unknownCategory).toBe(true);
  });

  it("同名パラメータが重なったら最初の値を使う", () => {
    expect(parseCatalogFilter({ category: ["3d-print", "acrylic"] }).category?.value).toBe("3d-print");
    expect(parseCatalogFilter({ sort: ["price-desc", "price-asc"] }).sort).toBe("price-desc");
  });

  it("空や未指定は絞り込みなし。未知の並び順は無視する", () => {
    expect(parseCatalogFilter({ category: "", sort: "random" })).toEqual({
      category: null,
      unknownCategory: false,
      sort: null,
    });
    expect(parseCatalogFilter({})).toEqual({ category: null, unknownCategory: false, sort: null });
  });
});

describe("applyCatalogFilter", () => {
  it("該当あり: 分類で絞り込み、全体の件数も返す", () => {
    const result = applyCatalogFilter(products, parseCatalogFilter({ category: "card-display" }));
    expect(result.state).toBe("results");
    expect(result.products.map((p) => p.id)).toEqual([1, 2]);
    expect(result.totalCount).toBe(3);
  });

  it("分類のみ0件: 全体が0件とは区別する", () => {
    const result = applyCatalogFilter(products, parseCatalogFilter({ category: "3d-print" }));
    expect(result.state).toBe("category-empty");
    expect(result.products).toEqual([]);
    expect(result.totalCount).toBe(3);
  });

  it("全商品0件: 分類の有無にかかわらず catalog-empty", () => {
    expect(applyCatalogFilter([], parseCatalogFilter({})).state).toBe("catalog-empty");
    expect(applyCatalogFilter([], parseCatalogFilter({ category: "acrylic" })).state).toBe("catalog-empty");
  });

  it("未知の分類: 全件を表示する", () => {
    const result = applyCatalogFilter(products, parseCatalogFilter({ category: "nope" }));
    expect(result.state).toBe("results");
    expect(result.products).toHaveLength(3);
  });

  it("並び順を適用し、元の配列は変えない", () => {
    const original = [...products];
    expect(applyCatalogFilter(products, parseCatalogFilter({ sort: "price-asc" })).products.map((p) => p.id)).toEqual([2, 3, 1]);
    expect(applyCatalogFilter(products, parseCatalogFilter({ sort: "price-desc" })).products.map((p) => p.id)).toEqual([1, 3, 2]);
    expect(applyCatalogFilter(products, parseCatalogFilter({})).products.map((p) => p.id)).toEqual([1, 2, 3]);
    expect(products).toEqual(original);
  });
});

describe("catalogAllHref", () => {
  it("絞り込みを外し、並び順は残す", () => {
    expect(catalogAllHref({ sort: null })).toBe("/products");
    expect(catalogAllHref({ sort: "price-asc" })).toBe("/products?sort=price-asc");
  });
});
