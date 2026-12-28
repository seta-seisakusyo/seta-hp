import { hasUploadVariants, uploadUrlFromFileName } from "@/lib/upload-paths";
import { getUploadVariant, parseVariantWidth } from "@/lib/upload-variants";

export const runtime = "nodejs";

/** アップロード画像の縮小版（#468）。縮小できない画像は元画像へ転送する。 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ width: string; fileName: string }> }
) {
  const { width: rawWidth, fileName } = await params;
  const width = parseVariantWidth(rawWidth);
  if (width === null || !hasUploadVariants(fileName)) return new Response(null, { status: 404 });

  const variant = await getUploadVariant(fileName, width);
  if (variant.status === "missing") {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (variant.status === "unsupported") {
    return new Response(null, {
      status: 307,
      headers: { Location: uploadUrlFromFileName(fileName), "Cache-Control": "public, max-age=3600" },
    });
  }
  return new Response(new Uint8Array(variant.buffer), {
    headers: {
      "Content-Type": "image/webp",
      // 差し替えるとファイル名が変わるので長く持たせる（元画像の /uploads/ と同じ30日）
      "Cache-Control": "public, max-age=2592000",
    },
  });
}
