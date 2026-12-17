import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  product: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
  work: { create: vi.fn(), update: vi.fn() },
  news: { create: vi.fn(), update: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ getPrismaClient: () => mocks }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn().mockResolvedValue({ user: { role: "ADMIN" } }) }));
vi.mock("@/lib/cache-tags", () => ({ revalidateProductPages: vi.fn(), revalidateWorkPages: vi.fn() }));
import { POST as createProduct, PUT as updateProduct } from "@/app/api/products/route";
import { POST as createWork, PUT as updateWork } from "@/app/api/works/route";
import { POST as createNews, PUT as updateNews } from "@/app/api/news/route";
const request = (body: unknown) => new NextRequest("http://localhost/api/resource", { method: "POST", body: JSON.stringify(body) });
// 商品の更新は編集開始時点の版を送り、版を条件に updateMany する（#460）。
const VERSION = "2026-12-17T03:00:00.000Z";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.product.findUnique.mockResolvedValue({ images: null, sleeve: null, updatedAt: new Date(VERSION) });
  mocks.product.updateMany.mockResolvedValue({ count: 1 });
});
const resources = [
  { create: createProduct, update: updateProduct, model: mocks.product, field: "name", base: { description: "説明", price: 100, category: "card-display" } },
  { create: createWork, update: updateWork, model: mocks.work, field: "title", base: { description: "説明", category: "laser" } },
  { create: createNews, update: updateNews, model: mocks.news, field: "title", base: { contents: "本文", date: "2026-09-23" } },
];
for (const resource of resources) {
  describe(resource.field + JSON.stringify(resource.base), () => {
    it("変換後のVARCHAR超過を作成・更新ともDB到達前に400にする", async () => {
      const body = { ...resource.base, [resource.field]: "<".repeat(50) };
      expect((await resource.create(request(body))).status).toBe(400);
      expect((await resource.update(request({ ...body, id: 1, expectedUpdatedAt: VERSION }))).status).toBe(400);
      expect(resource.model.create).not.toHaveBeenCalled();
      expect(resource.model.update).not.toHaveBeenCalled();
    });
    it("変換後191文字の境界値をそのまま保存する", async () => {
      const value = ">".repeat(47) + "abc";
      expect((await resource.create(request({ ...resource.base, [resource.field]: value }))).status).toBe(200);
      expect(resource.model.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ [resource.field]: "&gt;".repeat(47) + "abc" }) }));
    });
  });
}
it.each([{ price: 2147483648 }, { tags: "a".repeat(192) }, { tags: ["<".repeat(48)] }, { id: 2147483648 }])("DB境界を超える更新を拒否する: %j", async (fields) => {
  expect((await updateProduct(request({ id: 1, expectedUpdatedAt: VERSION, ...fields }))).status).toBe(400);
  expect(mocks.product.updateMany).not.toHaveBeenCalled();
});
it("部分更新では未送信項目を変更せず、URL・タグの明示クリアを保持する", async () => {
  expect((await updateProduct(request({ id: 1, expectedUpdatedAt: VERSION, purchaseUrl: "", tags: [] }))).status).toBe(200);
  expect(mocks.product.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ name: undefined, purchaseUrl: null, tags: "" }) }));
});
it("Amazon URL を作成時に保存し、更新時に空文字で明示クリアできる", async () => {
  const amazonUrl = "https://www.amazon.co.jp/dp/B0TEST1234";
  expect((await createProduct(request({ ...resources[0].base, name: "商品", amazonUrl }))).status).toBe(200);
  expect(mocks.product.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ amazonUrl }) }));
  expect((await updateProduct(request({ id: 1, expectedUpdatedAt: VERSION, amazonUrl: "" }))).status).toBe(200);
  expect(mocks.product.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ amazonUrl: null }) }));
});
it("Amazon 以外のURLを Amazon URL に入れると DB 到達前に400にする", async () => {
  expect((await updateProduct(request({ id: 1, expectedUpdatedAt: VERSION, amazonUrl: "https://example.thebase.in/items/1" }))).status).toBe(400);
  expect(mocks.product.updateMany).not.toHaveBeenCalled();
});
it("対応スリーブを保存し、null で登録を消せる", async () => {
  const sleeve = { name: "フルプロテクトスリーブ", maker: "", widthMm: 71, heightMm: 96, thicknessMm: 3, count: 8, discount: 880 };
  expect((await createProduct(request({ ...resources[0].base, name: "商品", sleeve }))).status).toBe(200);
  expect(mocks.product.create).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ sleeve: { ...sleeve, maker: null, images: [], alternatives: [] } }),
  }));
  // スリーブを変える更新は、旧スリーブ画像の後片付けのため旧値を読む。
  expect((await updateProduct(request({ id: 1, expectedUpdatedAt: VERSION, sleeve: null }))).status).toBe(200);
  expect(mocks.product.updateMany.mock.calls[0][0].data.sleeve).toBe(Prisma.JsonNull);
});
it("管理画面からは未保存の画像(file:番号)を指すスリーブを受け付けない", async () => {
  const response = await updateProduct(request({ id: 1, expectedUpdatedAt: VERSION, sleeve: { name: "S", images: ["file:0"] } }));
  expect(response.status).toBe(400);
  expect(mocks.product.updateMany).not.toHaveBeenCalled();
});
it("対応スリーブの名前がない・値引き額が負の値は DB 到達前に400にする", async () => {
  expect((await updateProduct(request({ id: 1, expectedUpdatedAt: VERSION, sleeve: { name: "" } }))).status).toBe(400);
  expect((await updateProduct(request({ id: 1, expectedUpdatedAt: VERSION, sleeve: { name: "S", discount: -1 } }))).status).toBe(400);
  expect((await updateProduct(request({ id: 1, expectedUpdatedAt: VERSION, sleeve: { name: "S", widthMm: "abc" } }))).status).toBe(400);
  expect(mocks.product.updateMany).not.toHaveBeenCalled();
});
