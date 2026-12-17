import { unstable_cache } from "next/cache";
import { getPrismaClient } from "@/lib/db";
import { getPrimaryProductImage, type ProductSummary } from "@/lib/types/product";
import { CACHE_REVALIDATE_SECONDS, CACHE_TAGS } from "@/lib/cache-tags";

type HomeProductData = {
  catalogueProducts: ProductSummary[];
};

/**
 * 商品管理で登録した公開商品を新しい順に取得し、トップのラインナップ用に整形して返す。
 * DBエラー時は空配列を返してトップが落ちないようにする。
 * ヒーロー画像は #329 から非表示なので、isHeroImage の候補は取得しない（#471。戻すときはここで抽出する）。
 * unstable_cache でキャッシュし、商品の書き込み時（products タグ）に無効化される。
 */
export const getHomeProductData = unstable_cache(
  async (): Promise<HomeProductData> => {
    try {
      const prisma = getPrismaClient();
      const products = await prisma.product.findMany({
        where: { isPublished: true },
        select: { id: true, name: true, price: true, images: true },
        orderBy: { createdAt: "desc" },
      });

      const catalogueProducts = products.map((p) => ({
        id: p.id,
        name: p.name,
        price: p.price,
        image: getPrimaryProductImage(p.images),
      }));

      return { catalogueProducts };
    } catch (error) {
      console.error("カタログ商品の取得に失敗:", error);
      return { catalogueProducts: [] };
    }
  },
  // 形が変わったため、以前の形のキャッシュを読まないようキーを改める（#471）
  ["home-product-data-v2"],
  { revalidate: CACHE_REVALIDATE_SECONDS, tags: [CACHE_TAGS.products] }
);
