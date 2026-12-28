import type { CSSProperties } from "react";
import Image from "next/image";
import { isUploadedImageUrl } from "@/lib/images";
import { uploadVariantSrcSet } from "@/lib/upload-paths";

interface UploadedImageProps {
  src: string;
  alt: string;
  sizes: string;
  objectFit: CSSProperties["objectFit"];
  priority?: boolean;
  /** 縮小版を使わず元画像を出す（拡大表示用） */
  original?: boolean;
}

/**
 * 親要素いっぱいに出す画像。アップロード画像は、画面に合う大きさの縮小版を配信する（#468）。
 * 起動後に追加された画像は next/image の最適化を通せない（isUploadedImageUrl 参照）ため、
 * 縮小版は /uploads-resized/ が作る。親要素に position: relative と寸法が必要。
 */
export default function UploadedImage({ src, alt, sizes, objectFit, priority, original }: UploadedImageProps) {
  const srcSet = original ? null : uploadVariantSrcSet(src);
  if (!srcSet) {
    return (
      <Image
        src={src}
        alt={alt}
        fill
        sizes={sizes}
        priority={priority}
        unoptimized={isUploadedImageUrl(src)}
        style={{ objectFit, objectPosition: "center center" }}
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- next/image の最適化を通せないため
    <img
      // loading・sizes・srcSet は src より前に置く（先に src を読み始めるブラウザがある）
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      sizes={sizes}
      srcSet={srcSet}
      src={src}
      alt={alt}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit, objectPosition: "center center" }}
    />
  );
}
