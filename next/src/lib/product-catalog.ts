// 商品一覧の絞り込み（#466）。URL の `?category=` `?sort=` を解釈し、表示する商品と状態を決める。

import { PRODUCT_CATEGORIES } from "@/lib/constants/categories";

type SearchParamValue = string | string[] | undefined;

export const CATALOG_SORTS = ["price-asc", "price-desc"] as const;
export type CatalogSort = (typeof CATALOG_SORTS)[number];

export interface CatalogFilter {
  /** 絞り込み中の分類（既知のものだけ） */
  category: { value: string; label: string } | null;
  /** `?category=` に未知の値が指定された（全件を表示する） */
  unknownCategory: boolean;
  sort: CatalogSort | null;
}

/** 同名パラメータが重なったら（`?category=a&category=b`）最初の値を使う */
function firstValue(value: SearchParamValue): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

export function parseCatalogFilter(params: { category?: SearchParamValue; sort?: SearchParamValue }): CatalogFilter {
  const categoryValue = firstValue(params.category);
  const category = categoryValue
    ? PRODUCT_CATEGORIES.find((c) => c.value === categoryValue) ?? null
    : null;
  const sortValue = firstValue(params.sort);
  const sort = CATALOG_SORTS.find((s) => s === sortValue) ?? null;
  return {
    category: category ? { value: category.value, label: category.label } : null,
    unknownCategory: Boolean(categoryValue) && !category,
    sort,
  };
}

/** 絞り込みを外した一覧の URL。並び順の指定は残す */
export function catalogAllHref(filter: Pick<CatalogFilter, "sort">): string {
  return filter.sort ? `/products?sort=${filter.sort}` : "/products";
}

export type CatalogState =
  /** 公開商品が1件もない */
  | "catalog-empty"
  /** 分類で絞り込んだら0件（ほかの分類には商品がある） */
  | "category-empty"
  | "results";

export function applyCatalogFilter<T extends { category: string; price: number }>(
  products: readonly T[],
  filter: CatalogFilter,
): { products: T[]; totalCount: number; state: CatalogState } {
  const filtered = filter.category
    ? products.filter((p) => p.category === filter.category!.value)
    : [...products];
  if (filter.sort === "price-asc") filtered.sort((a, b) => a.price - b.price);
  if (filter.sort === "price-desc") filtered.sort((a, b) => b.price - a.price);

  const state: CatalogState =
    products.length === 0 ? "catalog-empty" : filtered.length === 0 ? "category-empty" : "results";
  return { products: filtered, totalCount: products.length, state };
}
