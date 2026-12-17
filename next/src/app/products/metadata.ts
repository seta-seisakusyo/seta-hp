// 商品一覧のメタデータ。テストから JSX なしで読めるようページとは別ファイルにする（#467）
import type { Metadata } from "next";
import { buildPageMetadata } from "@/lib/metadata";

export const metadata: Metadata = buildPageMetadata({
  title: "Catalogue / 商品一覧",
  // 掲載商品の入れ替えで古くならないよう、枚数などの具体的な仕様は書かない（#467）
  description:
    "MLBカード・野球カードコレクター向けアクリルディスプレイの商品一覧。掲載中のモデルの価格と対応サイズを確認できます。枚数やサイズのオーダーメイドもご相談ください。",
  path: "/products",
});
