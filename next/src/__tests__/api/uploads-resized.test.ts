import { beforeEach, describe, expect, it, vi } from "vitest";

const { getUploadVariant } = vi.hoisted(() => ({ getUploadVariant: vi.fn() }));
vi.mock("@/lib/upload-variants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/upload-variants")>()),
  getUploadVariant,
}));
import { GET } from "@/app/uploads-resized/[width]/[fileName]/route";

const call = (width: string, fileName: string) =>
  GET(new Request("http://localhost/"), { params: Promise.resolve({ width, fileName }) });

beforeEach(() => getUploadVariant.mockReset());

describe("GET /uploads-resized/[width]/[fileName]", () => {
  it("縮小版を WebP で返す", async () => {
    getUploadVariant.mockResolvedValue({ status: "ok", buffer: Buffer.from("webp") });
    const response = await call("640", "a.png");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/webp");
    expect(response.headers.get("Cache-Control")).toContain("max-age=2592000");
    expect(await response.text()).toBe("webp");
  });

  it("縮小できない画像は元画像へ転送する", async () => {
    getUploadVariant.mockResolvedValue({ status: "unsupported" });
    const response = await call("640", "a.gif");
    expect(response.status).toBe(307);
    expect(response.headers.get("Location")).toBe("/uploads/a.gif");
  });

  it("元画像がなければ 404（キャッシュさせない）", async () => {
    getUploadVariant.mockResolvedValue({ status: "missing" });
    const response = await call("640", "gone.png");
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("決めていない幅・不正なファイル名は画像を読まずに 404", async () => {
    for (const [width, name] of [["641", "a.png"], ["640", "../secret.txt"], ["640", ".upload-sweep.json"]]) {
      expect((await call(width, name)).status).toBe(404);
    }
    expect(getUploadVariant).not.toHaveBeenCalled();
  });
});
