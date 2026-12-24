import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn() }));
vi.mock("@/lib/db", () => ({ getPrismaClient: () => ({ product: { findFirst: mocks.findFirst } }) }));

let live: typeof import("@/app/api/health/route").GET;
let ready: typeof import("@/app/api/health/ready/route").GET;
let limits: typeof import("@/lib/db-readiness");
let errorLog: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  // 実行中の問い合わせをモジュール内で共有しているので、テストごとに読み込み直す
  vi.resetModules();
  vi.useFakeTimers();
  mocks.findFirst.mockReset();
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  ({ GET: live } = await import("@/app/api/health/route"));
  ({ GET: ready } = await import("@/app/api/health/ready/route"));
  limits = await import("@/lib/db-readiness");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const never = () => new Promise(() => {});

async function expectUnavailable(response: Response, reason: string) {
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: "unavailable" });
  expect(errorLog).toHaveBeenLastCalledWith(`Readiness check failed: ${reason}`);
}

describe("/api/health", () => {
  it("DB に触れずに200を返す", async () => {
    const response = await live();
    expect(response.status).toBe(200);
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });
});

describe("/api/health/ready", () => {
  it.each([["商品あり", { id: 1 }], ["商品0件", null]])("%s は200", async (_label, row) => {
    mocks.findFirst.mockResolvedValue(row);
    const response = await ready();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(errorLog).not.toHaveBeenCalled();
  });

  it.each([
    ["P2021", "table_missing"],
    ["P2022", "column_missing"],
    ["P1001", "query_failed"],
  ])("%s は503で、内部情報を応答に出さない", async (code, reason) => {
    mocks.findFirst.mockRejectedValue(Object.assign(new Error("Can't reach mysql:3306"), { code }));
    await expectUnavailable(await ready(), reason);
  });

  it("応答がなければ制限時間で503にする", async () => {
    mocks.findFirst.mockImplementation(never);
    const pending = ready();
    await vi.advanceTimersByTimeAsync(limits.READINESS_TIMEOUT_MS);
    await expectUnavailable(await pending, "timeout");
  });

  it("同時の確認は1本の問い合わせにまとめ、終わったら次は新しく問い合わせる", async () => {
    mocks.findFirst.mockResolvedValue(null);
    await Promise.all([ready(), ready(), ready()]);
    expect(mocks.findFirst).toHaveBeenCalledTimes(1);
    await ready();
    expect(mocks.findFirst).toHaveBeenCalledTimes(2);
  });

  it("失敗のあと DB が戻れば200に戻る", async () => {
    mocks.findFirst.mockRejectedValueOnce(new Error("down")).mockResolvedValue(null);
    expect((await ready()).status).toBe(503);
    expect((await ready()).status).toBe(200);
  });

  it("問い合わせが固まったままでも、一定時間後は新しく問い合わせて復旧に気づく", async () => {
    mocks.findFirst.mockImplementationOnce(never).mockResolvedValue(null);
    const first = ready();
    await vi.advanceTimersByTimeAsync(limits.READINESS_TIMEOUT_MS);
    expect((await first).status).toBe(503);
    await vi.advanceTimersByTimeAsync(limits.READINESS_REUSE_MS);
    expect((await ready()).status).toBe(200);
  });
});
