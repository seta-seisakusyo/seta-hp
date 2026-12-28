import { mkdir, mkdtemp, readdir, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasUploadVariants, UPLOAD_VARIANT_WIDTHS, uploadVariantSrcSet } from "@/lib/upload-paths";
import { unlinkUpload } from "@/lib/upload-storage";
import { getUploadVariant, parseVariantWidth } from "@/lib/upload-variants";

let root: string;
let uploadDir: string;
let variantDir: string;
const variants = async () =>
  (await readdir(variantDir, { recursive: true, withFileTypes: true }).catch(() => []))
    .filter((entry) => entry.isFile())
    .map((entry) => `${path.basename(entry.parentPath)}/${entry.name}`)
    .sort();
const photo = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#884422" } });
const get = (name: string, width: 320 | 640 | 1920) => getUploadVariant(name, width, { uploadDir, variantDir });

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "upload-variants-"));
  uploadDir = path.join(root, "uploads");
  variantDir = path.join(root, "variants");
  await mkdir(uploadDir);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("getUploadVariant", () => {
  it("後から追加した画像の縮小版を作り、次からは保存したものを返す", async () => {
    await photo(1600, 800).png().toFile(path.join(uploadDir, "a.png"));
    const first = await get("a.png", 640);
    if (first.status !== "ok") throw new Error(first.status);
    expect(await sharp(first.buffer).metadata()).toMatchObject({ format: "webp", width: 640, height: 320 });
    expect(await variants()).toEqual(["640/a.png.webp"]);

    await writeFile(path.join(variantDir, "640", "a.png.webp"), "cached");
    expect(await get("a.png", 640)).toEqual({ status: "ok", buffer: Buffer.from("cached") });
  });

  it("元画像より大きくはしない", async () => {
    await photo(500, 700).jpeg().toFile(path.join(uploadDir, "small.jpg"));
    const result = await get("small.jpg", 1920);
    if (result.status !== "ok") throw new Error(result.status);
    expect((await sharp(result.buffer).metadata()).width).toBe(500);
  });

  it("撮影時の向き（EXIF）を反映する", async () => {
    await photo(1000, 500).jpeg().withMetadata({ orientation: 6 }).toFile(path.join(uploadDir, "r.jpg"));
    const result = await get("r.jpg", 320);
    if (result.status !== "ok") throw new Error(result.status);
    expect(await sharp(result.buffer).metadata()).toMatchObject({ width: 320, height: 640 });
  });

  it("同時に要求されても、書きかけのファイルを残さず同じ結果を返す", async () => {
    await photo(1600, 800).png().toFile(path.join(uploadDir, "a.png"));
    const results = await Promise.all([get("a.png", 640), get("a.png", 640), get("a.png", 320)]);
    expect(results.map((result) => result.status)).toEqual(["ok", "ok", "ok"]);
    expect(await variants()).toEqual(["320/a.png.webp", "640/a.png.webp"]);
  });

  it("元画像がなければ、縮小版が残っていても返さない", async () => {
    await mkdir(path.join(variantDir, "640"), { recursive: true });
    await writeFile(path.join(variantDir, "640", "gone.png.webp"), "cached");
    expect(await get("gone.png", 640)).toEqual({ status: "missing" });
  });

  it("壊れた画像・アニメーションは縮小しない", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await writeFile(path.join(uploadDir, "broken.png"), "broken");
    // 2コマを別の色にする（同じ絵だと1コマにまとめられる）
    const frames = Buffer.concat([Buffer.alloc(20 * 20 * 3, 0), Buffer.alloc(20 * 20 * 3, 255)]);
    await sharp(frames, { raw: { width: 20, height: 40, channels: 3, pageHeight: 20 } })
      .gif({ delay: [100, 100] })
      .toFile(path.join(uploadDir, "anime.gif"));
    expect((await sharp(path.join(uploadDir, "anime.gif")).metadata()).pages).toBe(2);
    expect(await get("broken.png", 640)).toEqual({ status: "unsupported" });
    expect(await get("anime.gif", 640)).toEqual({ status: "unsupported" });
    expect(await variants()).toEqual([]);
  });

  it("動く PNG（APNG）は縮小しない", async () => {
    const png = await photo(1000, 500).png().toBuffer();
    // IHDR（先頭33バイトまで）の直後に acTL チャンクを入れる
    const actl = Buffer.alloc(20);
    actl.writeUInt32BE(8, 0);
    actl.write("acTL", 4, "latin1");
    await writeFile(path.join(uploadDir, "apng.png"), Buffer.concat([png.subarray(0, 33), actl, png.subarray(33)]));
    expect(await get("apng.png", 640)).toEqual({ status: "unsupported" });
  });

  it("保存に失敗しても画像を返し、一時ファイルを残さない", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await photo(1600, 800).png().toFile(path.join(uploadDir, "a.png"));
    // 置き換え先と同じ名前のディレクトリがあると rename が失敗する
    await mkdir(path.join(variantDir, "640", "a.png.webp", "x"), { recursive: true });
    expect((await get("a.png", 640)).status).toBe("ok");
    expect(await variants()).toEqual([]);
  });

  it("元画像を消すと縮小版も消え、ほかの画像の縮小版は残る", async () => {
    await photo(1600, 800).png().toFile(path.join(uploadDir, "a.png"));
    await photo(1600, 800).png().toFile(path.join(uploadDir, "keep.png"));
    await Promise.all([get("a.png", 320), get("a.png", 640), get("keep.png", 640)]);
    expect(await unlinkUpload("a.png", { uploadDir, variantDir })).toBe(true);
    expect(await variants()).toEqual(["640/keep.png.webp"]);
  });
});

describe("縮小版の URL", () => {
  it("アップロード画像だけ srcset を作る（旧ドメインの絶対 URL も同じ画像として扱う）", () => {
    const expected = UPLOAD_VARIANT_WIDTHS.map((width) => `/uploads-resized/${width}/a-1.png ${width}w`).join(", ");
    expect(uploadVariantSrcSet("/uploads/a-1.png")).toBe(expected);
    expect(uploadVariantSrcSet("https://setaseisakusyo.com/uploads/a-1.png")).toBe(expected);
    for (const url of ["/kaza-love_logo.png", "https://example.com/uploads/a.png", "/uploads/%E5%86%99%E7%9C%9F.png"]) {
      expect(uploadVariantSrcSet(url)).toBeNull();
    }
  });

  it("決めた幅と安全なファイル名だけを受け付ける", () => {
    expect(parseVariantWidth("640")).toBe(640);
    for (const value of ["641", "0640", "640.0", "", "99999"]) expect(parseVariantWidth(value)).toBeNull();
    for (const name of ["../a.png", "..", ".upload-sweep.json", "a/b.png", "a\\b.png", "a%2fb.png"]) {
      expect(hasUploadVariants(name)).toBe(false);
    }
  });
});
