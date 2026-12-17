import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { jsonRequest, roleCases, sessionFor } from "../helpers/api";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  product: { findMany: vi.fn(), count: vi.fn(), create: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
  revalidateProductPages: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ getPrismaClient: () => ({ product: mocks.product }) }));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/cache-tags", () => ({ revalidateProductPages: mocks.revalidateProductPages }));
// 画像ファイルの後片付けは #406 の対象。ここでは呼び出しだけを止める。
vi.mock("@/lib/uploaded-files", () => ({
  collectImageUrls: vi.fn(() => []),
  deleteUnusedUploadedFiles: vi.fn(),
}));

import { GET as listProducts, POST as createProduct, PUT as updateProduct } from "@/app/api/products/route";
import { collectImageUrls, deleteUnusedUploadedFiles } from "@/lib/uploaded-files";

const url = "http://localhost/api/products";
const validCreate = { name: "商品", description: "説明", price: 100, category: "card-display" };
// 編集を始めた時点の版（一覧の updatedAt）。#460
const VERSION = "2026-12-17T03:00:00.000Z";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue(null);
  mocks.product.findMany.mockResolvedValue([{ id: 1 }]);
  mocks.product.count.mockResolvedValue(1);
  mocks.product.create.mockResolvedValue({ id: 1 });
  mocks.product.findUnique.mockResolvedValue({ images: ["/uploads/a.webp"], sleeve: null, updatedAt: new Date(VERSION) });
  mocks.product.updateMany.mockResolvedValue({ count: 1 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("商品一覧（GET）", () => {
  it("公開用は未ログインでも取得でき、公開中の商品だけに絞る", async () => {
    const response = await listProducts(new NextRequest(url));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ products: [{ id: 1 }], total: 1, page: 1 });
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.product.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { isPublished: true },
      orderBy: { createdAt: "desc" },
    }));
    expect(mocks.product.count).toHaveBeenCalledWith({ where: { isPublished: true } });
  });

  it("includeUnpublished が true 以外の値なら公開中だけ（認証も求めない）", async () => {
    await listProducts(new NextRequest(`${url}?includeUnpublished=1`));
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { isPublished: true } }));
  });

  it.each(roleCases("EDITOR"))("非公開を含む一覧: $label → $status", async ({ role, allowed, status }) => {
    mocks.auth.mockResolvedValue(sessionFor(role));
    const response = await listProducts(new NextRequest(`${url}?includeUnpublished=true`));
    expect(response.status).toBe(status);
    if (allowed) {
      expect(mocks.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    } else {
      expect(mocks.product.findMany).not.toHaveBeenCalled();
    }
  });

  it("page・limit でページ分けする", async () => {
    const response = await listProducts(new NextRequest(`${url}?page=2&limit=3`));
    expect(await response.json()).toMatchObject({ page: 2, limit: 3 });
    expect(mocks.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 3, skip: 3 }));
  });

  it("DB エラーは500", async () => {
    mocks.product.findMany.mockRejectedValue(new Error("down"));
    expect((await listProducts(new NextRequest(url))).status).toBe(500);
  });
});

describe("商品の作成・更新の権限", () => {
  it.each(roleCases("EDITOR"))("作成: $label → $status", async ({ role, allowed, status }) => {
    mocks.auth.mockResolvedValue(sessionFor(role));
    expect((await createProduct(jsonRequest(url, "POST", validCreate))).status).toBe(status);
    expect(mocks.product.create).toHaveBeenCalledTimes(allowed ? 1 : 0);
    expect(mocks.revalidateProductPages).toHaveBeenCalledTimes(allowed ? 1 : 0);
  });

  it.each(roleCases("EDITOR"))("更新: $label → $status", async ({ role, allowed, status }) => {
    mocks.auth.mockResolvedValue(sessionFor(role));
    expect((await updateProduct(jsonRequest(url, "PUT", { id: 1, expectedUpdatedAt: VERSION, name: "更新" }))).status).toBe(status);
    expect(mocks.product.updateMany).toHaveBeenCalledTimes(allowed ? 1 : 0);
  });

  it("権限の確認は入力の検証より先（未ログインなら不正な本文でも401）", async () => {
    expect((await createProduct(jsonRequest(url, "POST", { price: "abc" }))).status).toBe(401);
  });
});

describe("商品の作成", () => {
  it("未指定の項目は既定値（公開・在庫あり・ヒーロー画像でない）で作成する", async () => {
    mocks.auth.mockResolvedValue(sessionFor("EDITOR"));
    await createProduct(jsonRequest(url, "POST", validCreate));
    expect(mocks.product.create.mock.calls[0][0].data).toMatchObject({
      isPublished: true,
      isHeroImage: false,
      stock: "在庫あり",
      purchaseUrl: null,
      amazonUrl: null,
    });
  });

  it("商品がなければ、更新せず404", async () => {
    mocks.auth.mockResolvedValue(sessionFor("EDITOR"));
    mocks.product.findUnique.mockResolvedValue(null);
    for (const body of [{ name: "更新" }, { images: ["/uploads/a.png"] }]) {
      const response = await updateProduct(jsonRequest(url, "PUT", { id: 999, expectedUpdatedAt: VERSION, ...body }));
      expect(response.status).toBe(404);
    }
    expect(mocks.product.updateMany).not.toHaveBeenCalled();
  });
});

// 別タブ・設計ツールでの更新を、古いフォームの保存で巻き戻さない（#460）。
describe("商品の更新: 同時編集", () => {
  const cleanup = vi.mocked(deleteUnusedUploadedFiles);
  beforeEach(() => {
    mocks.auth.mockResolvedValue(sessionFor("EDITOR"));
    vi.mocked(collectImageUrls).mockImplementation((record) => (record.images as string[]) ?? []);
  });

  it("一覧は編集の版として updatedAt を返す", async () => {
    mocks.auth.mockResolvedValue(sessionFor("EDITOR"));
    await listProducts(new NextRequest(`${url}?includeUnpublished=true`));
    expect(mocks.product.findMany.mock.calls[0][0].select).toMatchObject({ updatedAt: true });
  });

  it("版が一致すれば、版を条件に更新し、差し替えた旧画像を後片付けに渡す", async () => {
    const response = await updateProduct(jsonRequest(url, "PUT", { id: 1, expectedUpdatedAt: VERSION, images: ["/uploads/b.webp"] }));
    expect(response.status).toBe(200);
    expect(mocks.product.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 1, updatedAt: new Date(VERSION) },
      data: expect.objectContaining({ images: ["/uploads/b.webp"] }),
    }));
    expect(cleanup).toHaveBeenCalledWith(expect.anything(), ["/uploads/a.webp"]);
    expect(mocks.revalidateProductPages).toHaveBeenCalledOnce();
  });

  it("isHeroImage を送らない保存（管理画面の通常の編集）は、保存済みのヒーロー設定を変えない（#471）", async () => {
    const response = await updateProduct(jsonRequest(url, "PUT", { id: 1, expectedUpdatedAt: VERSION, name: "新しい名前" }));
    expect(response.status).toBe(200);
    const { data } = mocks.product.updateMany.mock.calls[0][0];
    expect(data.name).toBe("新しい名前");
    expect(data.isHeroImage).toBeUndefined();
  });

  it("別タブで画像を A→B に差し替えた後、古いフォームの保存は 409 で止め、B を後片付けに渡さない", async () => {
    // タブ1 の保存で DB は B・新しい版になっている。タブ2 は A と古い版のまま説明だけ変えて保存する。
    mocks.product.findUnique.mockResolvedValue({ images: ["/uploads/b.webp"], sleeve: null, updatedAt: new Date("2026-12-17T03:05:00.000Z") });
    const response = await updateProduct(jsonRequest(url, "PUT", {
      id: 1, expectedUpdatedAt: VERSION, description: "説明だけ変更", images: ["/uploads/a.webp"],
    }));
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("上書きを防ぐため保存していません") });
    expect(mocks.product.updateMany).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
    expect(mocks.revalidateProductPages).not.toHaveBeenCalled();
  });

  it("別タブで非公開にした後、古いフォーム（公開のまま）の保存で公開に戻さない", async () => {
    mocks.product.findUnique.mockResolvedValue({ images: null, sleeve: null, updatedAt: new Date("2026-12-17T03:01:00.000Z") });
    const response = await updateProduct(jsonRequest(url, "PUT", { id: 1, expectedUpdatedAt: VERSION, isPublished: true, price: 120 }));
    expect(response.status).toBe(409);
    expect(mocks.product.updateMany).not.toHaveBeenCalled();
  });

  it("設計ツールから更新された後に、管理画面の古いフォームを保存しても上書きしない", async () => {
    // 設計連携の更新でも updatedAt は進む（@updatedAt）。
    mocks.product.findUnique.mockResolvedValue({
      images: ["/uploads/designer-new.webp"], sleeve: { name: "新スリーブ", images: ["/uploads/s.webp"] },
      updatedAt: new Date("2026-12-17T04:00:00.000Z"),
    });
    const response = await updateProduct(jsonRequest(url, "PUT", {
      id: 1, expectedUpdatedAt: VERSION, images: ["/uploads/a.webp"], sleeve: null,
    }));
    expect(response.status).toBe(409);
    expect(mocks.product.updateMany).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
  });

  it("読んでから書くまでの間に更新されたら（条件つき更新が0件）、409 で止めて後片付けしない", async () => {
    mocks.product.updateMany.mockResolvedValue({ count: 0 });
    const response = await updateProduct(jsonRequest(url, "PUT", { id: 1, expectedUpdatedAt: VERSION, images: ["/uploads/b.webp"] }));
    expect(response.status).toBe(409);
    expect(cleanup).not.toHaveBeenCalled();
    expect(mocks.revalidateProductPages).not.toHaveBeenCalled();
  });

  it("版を送らない（古い画面のままの）更新は 400 で、DB に触れない", async () => {
    const response = await updateProduct(jsonRequest(url, "PUT", { id: 1, name: "更新" }));
    expect(response.status).toBe(400);
    expect(mocks.product.findUnique).not.toHaveBeenCalled();
    expect(mocks.product.updateMany).not.toHaveBeenCalled();
  });
});
