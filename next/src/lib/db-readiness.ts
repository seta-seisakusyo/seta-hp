import { getPrismaClient } from "@/lib/db";

/** DB の応答を待つ上限。監視・デプロイ側の curl の制限時間（5秒以上）より短くする。 */
export const READINESS_TIMEOUT_MS = 3_000;
/** 応答のない問い合わせを使い回す上限。接続が固まったままでも、これを過ぎたら新しく問い合わせて復旧に気づけるようにする。 */
export const READINESS_REUSE_MS = 15_000;

export type ReadinessFailure = "timeout" | "table_missing" | "column_missing" | "query_failed";
export type ReadinessResult = { ok: true } | { ok: false; reason: ReadinessFailure };

let inFlight: { startedAt: number; result: Promise<ReadinessResult> } | null = null;

function classifyError(error: unknown): ReadinessFailure {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "P2021") return "table_missing";
  if (code === "P2022") return "column_missing";
  return "query_failed";
}

async function readProduct(): Promise<ReadinessResult> {
  try {
    // select を付けず全列を読む。migration の漏れで列が足りない場合も失敗として拾うため。
    // 商品が0件なら null が返り、これは正常。
    await getPrismaClient().product.findFirst();
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: classifyError(error) };
  }
}

/** 同時に来た確認は1本の問い合わせにまとめ、DB が遅いときに接続を使い切らないようにする。 */
function sharedRead(): Promise<ReadinessResult> {
  const now = Date.now();
  if (inFlight && now - inFlight.startedAt < READINESS_REUSE_MS) return inFlight.result;
  const current = { startedAt: now, result: readProduct() };
  inFlight = current;
  void current.result.then(() => {
    if (inFlight === current) inFlight = null;
  });
  return current.result;
}

/** アプリから商品テーブルを読めるかを、制限時間つきで確かめる。例外は投げない。 */
export async function checkDatabaseReadiness(): Promise<ReadinessResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ReadinessResult>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason: "timeout" }), READINESS_TIMEOUT_MS);
  });
  try {
    return await Promise.race([sharedRead(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
