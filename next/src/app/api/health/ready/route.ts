import { NextResponse } from "next/server";
import { checkDatabaseReadiness } from "@/lib/db-readiness";

export const dynamic = "force-dynamic";

/**
 * アプリから商品 DB を読めるかの確認（#473）。デプロイ判定と monitor.sh が使う。
 * コンテナの healthcheck には使わない（DB の一時障害でアプリまで異常扱いにしないため。そちらは /api/health）。
 */
export async function GET() {
  const result = await checkDatabaseReadiness();
  const headers = { "Cache-Control": "no-store" };
  if (result.ok) return NextResponse.json({ status: "ok" }, { headers });

  // 理由はサーバーのログだけに残し、応答には出さない。
  console.error(`Readiness check failed: ${result.reason}`);
  return NextResponse.json({ status: "unavailable" }, { status: 503, headers });
}
