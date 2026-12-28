import { mkdir, readFile, rename, rm, stat, writeFile } from "fs/promises";
import path from "path";
import crypto from "crypto";
import sharp from "sharp";
import { UPLOAD_VARIANT_WIDTHS, type UploadVariantWidth } from "@/lib/upload-paths";
import { getActualMimeType } from "@/lib/upload-validation";
import { getUploadDir, getUploadVariantDir, removeUploadVariants, uploadVariantPath } from "@/lib/upload-storage";

/**
 * アップロード画像の縮小版（WebP）を、最初に必要になったときに作る（#468）。
 *
 * 作ったものはコンテナ内のキャッシュに置く。元画像・DB・バックアップには含めず、
 * 消えても（デプロイなどで）次の表示で作り直す。元画像を消すと unlinkUpload が一緒に消す。
 */

const WEBP_QUALITY = 80;
/** これより画素の多い画像は縮小せず元画像を使う（本番サーバーのメモリを守る）。 */
const MAX_INPUT_PIXELS = 60_000_000;

export type UploadVariantResult =
  | { status: "ok"; buffer: Buffer }
  /** 元画像がない */
  | { status: "missing" }
  /** アニメーション・壊れた画像など、縮小版を作れない（元画像を使う） */
  | { status: "unsupported" };

type VariantOptions = { uploadDir?: string; variantDir?: string };

export function parseVariantWidth(value: string): UploadVariantWidth | null {
  return UPLOAD_VARIANT_WIDTHS.find((width) => String(width) === value) ?? null;
}

async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

/** 動く PNG（APNG）か。sharp はコマ数を返さないので、画像データより前の acTL チャンクで見分ける。 */
function isAnimatedPng(buffer: Buffer): boolean {
  if (getActualMimeType(buffer) !== "image/png") return false;
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    if (type === "acTL") return true;
    if (type === "IDAT") return false;
    offset += 12 + buffer.readUInt32BE(offset);
  }
  return false;
}

async function createVariant(
  fileName: string,
  width: UploadVariantWidth,
  originalPath: string,
  variantDir: string
): Promise<UploadVariantResult> {
  let buffer: Buffer;
  try {
    const input = await readFile(originalPath);
    if (isAnimatedPng(input)) return { status: "unsupported" };
    const image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS });
    // アニメーションは1コマ目だけになってしまうので縮小しない
    if (((await image.metadata()).pages ?? 1) > 1) return { status: "unsupported" };
    // rotate(): 撮影時の向き（EXIF）を画素に反映する。縮小版には EXIF を残さない
    buffer = await image
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "missing" };
    console.error("[upload-variants] 縮小版を作れませんでした:", fileName, error);
    return { status: "unsupported" };
  }

  const variantPath = uploadVariantPath(variantDir, width, fileName);
  // 書きかけのファイルを読ませないよう、別名で書いてから置き換える
  const temporaryPath = `${variantPath}.${crypto.randomUUID()}.tmp`;
  try {
    await mkdir(path.dirname(variantPath), { recursive: true });
    await writeFile(temporaryPath, buffer);
    await rename(temporaryPath, variantPath);
    // 作っている間に元画像が消されていたら、縮小版も残さない
    if (!(await isFile(originalPath))) await removeUploadVariants(fileName, { variantDir });
  } catch (error) {
    // 保存できなくても、作った画像は返せる
    console.error("[upload-variants] 縮小版を保存できませんでした:", variantPath, error);
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
  return { status: "ok", buffer };
}

const pending = new Map<string, Promise<UploadVariantResult>>();
let queue: Promise<unknown> = Promise.resolve();

/** 縮小版を返す。なければ作る。同じ画像の要求はまとめ、変換は1枚ずつ行う（メモリの使いすぎを防ぐ）。 */
export async function getUploadVariant(
  fileName: string,
  width: UploadVariantWidth,
  { uploadDir = getUploadDir(), variantDir = getUploadVariantDir() }: VariantOptions = {}
): Promise<UploadVariantResult> {
  const originalPath = path.join(uploadDir, fileName);
  if (!(await isFile(originalPath))) return { status: "missing" };

  const variantPath = uploadVariantPath(variantDir, width, fileName);
  try {
    return { status: "ok", buffer: await readFile(variantPath) };
  } catch {
    // まだない
  }

  const running = pending.get(variantPath);
  if (running) return running;
  const task = queue
    .then(() => createVariant(fileName, width, originalPath, variantDir))
    .finally(() => pending.delete(variantPath));
  pending.set(variantPath, task);
  queue = task.catch(() => undefined);
  return task;
}
