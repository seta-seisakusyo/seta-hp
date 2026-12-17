import { Box } from "@mui/material";
import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { getPrismaClient } from "@/lib/db";
import { CACHE_REVALIDATE_SECONDS, CACHE_TAGS } from "@/lib/cache-tags";
import ProductsGrid from "./_components/ProductsGrid";
import PageHero from "@/components/PageHero";
import DarkCtaSection from "@/components/DarkCtaSection";
import { getPrimaryProductImage } from "@/lib/types/product";
import { buildPageMetadata } from "@/lib/metadata";
import { applyCatalogFilter, parseCatalogFilter } from "@/lib/product-catalog";

// searchParams（カテゴリ・ソート）に依存するため動的レンダリング。
// 公開商品の取得は unstable_cache（products タグ）でキャッシュし、絞り込みはメモリ上で行う。
export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPageMetadata({
  title: "Catalogue / 商品一覧",
  description:
    "MLBカード・野球カードコレクター向けアクリルディスプレイの商品一覧。8枚・16枚・25枚の壁面展示モデルやオーダーメイドに対応。",
  path: "/products",
});

// 公開商品の全件取得（新着順）。商品の書き込み時に products タグで無効化される。
const getPublishedProducts = unstable_cache(
  async () => {
    const prisma = getPrismaClient();
    const products = await prisma.product.findMany({
      where: { isPublished: true },
      select: { id: true, name: true, category: true, price: true, tags: true, images: true },
      orderBy: { createdAt: "desc" },
    });
    return products.map((product) => ({
      id: product.id,
      name: product.name,
      category: product.category,
      price: product.price,
      tags: product.tags,
      image: getPrimaryProductImage(product.images),
    }));
  },
  ["published-products"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: [CACHE_TAGS.products] }
);

interface ProductsPageProps {
  searchParams: Promise<{ category?: string | string[]; sort?: string | string[] }>;
}

export default async function ProductsPage({ searchParams }: ProductsPageProps) {
  const filter = parseCatalogFilter(await searchParams);
  // 並び順の指定がなければ取得時点の新着順
  const { products, totalCount, state } = applyCatalogFilter(await getPublishedProducts(), filter);

  return (
    <Box sx={{ bgcolor: "#FFFFFF" }}>
      <PageHero
        eyebrow="Catalogue · 商品一覧"
        heading="カタログ"
        subtitle="— Built for collectors who actually display their cards."
        statsWrap
        stats={[
          // 絞り込み中でも「掲載0件」と読めないよう、掲載数は全体の件数を出す（#466）
          { value: totalCount, label: "Products listed" },
          { value: "100%", label: "Hand-finished" },
        ]}
      />
      <ProductsGrid products={products} filter={filter} totalCount={totalCount} state={state} />
      <DarkCtaSection
        heading={
          <>
            既製品にない、<br />
            <em>あなただけの一品。</em>
          </>
        }
        body="50枚以上の大型システム、AWARD HISTORY のような特注品、サイズ・形状のカスタマイズなど、お気軽にご相談ください。一品からお作りします。"
        primaryLabel="特注品のご相談"
        secondaryHref="/gallery"
        secondaryLabel="制作事例を見る"
      />
    </Box>
  );
}
