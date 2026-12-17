import { describe, expect, it } from "vitest";

// 商品一覧のメタデータ（#467）

import { metadata } from "@/app/products/metadata";

describe("商品一覧のメタデータ", () => {
  const description = metadata.description as string;

  it("通常・OG・X の説明が同じで、canonical は /products", () => {
    expect(description).toBeTruthy();
    expect(metadata.openGraph?.description).toBe(description);
    expect(metadata.twitter?.description).toBe(description);
    expect(metadata.alternates?.canonical).toBe("/products");
    expect(metadata.openGraph?.url).toBe("https://kaza-love.com/products");
  });

  it("掲載商品の枚数を固定で書かない（商品の入れ替えで古くならない）", () => {
    for (const text of [description, metadata.openGraph?.description, metadata.twitter?.description]) {
      expect(text).not.toMatch(/\d+\s*枚/);
    }
  });
});
