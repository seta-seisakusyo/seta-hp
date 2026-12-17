import { Box } from "@mui/material";
import { FONT_ITALIC } from "@/theme/themeConstants";
import Link from "next/link";
import EmptyState from "@/components/EmptyState";
import SectionContainer from "@/components/SectionContainer";
import {
  CardTitle,
  COMPACT_CARD_LAYOUT_SX,
  ProductCardFrame,
  ProductCardMedia,
  ProductPriceRow,
} from "@/components/product/ProductCardPrimitives";
import { getProductCategoryLabel } from "@/lib/constants/categories";
import { parseTags, type ProductGridItem } from "@/lib/types/product";
import { formatRefNumber } from "@/lib/format";
import { catalogAllHref, type CatalogFilter, type CatalogState } from "@/lib/product-catalog";

interface Props {
  products: ProductGridItem[];
  filter: CatalogFilter;
  /** 絞り込み前の公開商品の件数 */
  totalCount: number;
  state: CatalogState;
}

const SHOW_ALL_LINK_SX = {
  display: "inline-flex",
  alignItems: "center",
  minHeight: 40,
  px: 2,
  borderRadius: "999px",
  border: "1px solid",
  borderColor: "divider",
  color: "text.primary",
  fontSize: "13px",
  fontWeight: 600,
  textDecoration: "none",
  "&:hover": { borderColor: "primary.main", color: "primary.main" },
} as const;

function ShowAllLink({ filter, totalCount }: { filter: CatalogFilter; totalCount: number }) {
  return (
    <Box component={Link} href={catalogAllHref(filter)} sx={SHOW_ALL_LINK_SX}>
      すべての商品を見る（{totalCount}点）
    </Box>
  );
}

/** 絞り込みの状態（分類名・件数・解除リンク）。絞り込みがなければ出さない */
function FilterBar({ filter, count, totalCount }: { filter: CatalogFilter; count: number; totalCount: number }) {
  if (!filter.category && !filter.unknownCategory) return null;
  return (
    <Box
      role="status"
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 1.5,
        mb: { xs: 2.5, md: 3.5 },
        pb: 2,
        borderBottom: "1px solid",
        borderColor: "divider",
      }}
    >
      <Box sx={{ fontSize: "14px", color: "text.secondary" }}>
        {filter.category ? (
          <>
            分類: <Box component="strong" sx={{ color: "text.primary" }}>{filter.category.label}</Box>（{count}点）
          </>
        ) : (
          "指定された分類は見つかりませんでした。すべての商品を表示しています。"
        )}
      </Box>
      {filter.category && <ShowAllLink filter={filter} totalCount={totalCount} />}
    </Box>
  );
}

const ProductsGrid: React.FC<Props> = ({ products, filter, totalCount, state }) => {

  if (state === "catalog-empty") {
    return <EmptyState title="商品を準備中" description="標準ラインナップを準備しています。" />;
  }

  // 分類だけが0件。カタログ全体が準備中に見えないよう、分類名と全件への戻り方を出す（#466）
  if (state === "category-empty" && filter.category) {
    return (
      <EmptyState
        eyebrow={filter.category.label}
        title="この分類の商品は準備中です"
        description={`「${filter.category.label}」の商品は現在掲載していません。ほかの商品は掲載中です。`}
        action={<ShowAllLink filter={filter} totalCount={totalCount} />}
      />
    );
  }

  return (
    <Box component="section" sx={{ py: { xs: 4, md: 6 } }}>
      <SectionContainer>
        <FilterBar filter={filter} count={products.length} totalCount={totalCount} />
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(3, 1fr)" },
            gap: { xs: 2, md: 3.5 },
          }}
        >
          {products.map((p) => {
            const tags = parseTags(p.tags);
            const isPopular = tags.includes("人気");
            const isNew = tags.includes("NEW");
            const ref = formatRefNumber(p.id);

            return (
              <Link
                key={p.id}
                href={`/products/${p.id}`}
                style={{ textDecoration: "none", color: "inherit" }}
              >
                <ProductCardFrame>
                  <Box sx={COMPACT_CARD_LAYOUT_SX}>
                  <ProductCardMedia
                    src={p.image}
                    alt={p.name}
                    sizes="(max-width: 600px) 100vw, (max-width: 960px) 50vw, 33vw"
                    placeholder={`No. ${ref}`}
                    badge={(isPopular || isNew) && (
                      <Box
                        sx={{
                          position: "absolute",
                          top: 16,
                          left: 16,
                          bgcolor: isPopular ? "primary.main" : "background.dark",
                          color: "#FFFFFF",
                          px: 1.25,
                          py: 0.625,
                          borderRadius: "999px",
                          fontSize: { xs: "11px", md: "10px" },
                          fontWeight: 700,
                          letterSpacing: "0.15em",
                          textTransform: "uppercase",
                        }}
                      >
                        {isPopular ? "Popular" : "New"}
                      </Box>
                    )}
                  />

                  <Box sx={{ p: { xs: "16px 16px 18px", sm: "24px 24px 28px" } }}>
                    <Box
                      sx={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "baseline",
                        flexWrap: "wrap",
                        gap: 1,
                        mb: { xs: 1, sm: 1.5 },
                      }}
                    >
                      <Box
                        sx={{
                          fontFamily: FONT_ITALIC,
                          fontStyle: "italic",
                          color: "primary.main",
                          fontSize: "13px",
                          letterSpacing: "0.05em",
                        }}
                      >
                        Ref. {ref}
                      </Box>
                      <Box
                        sx={{
                          fontSize: "12px",
                          color: "text.secondary",
                          letterSpacing: "0.12em",
                          textTransform: "uppercase",
                          fontWeight: 500,
                        }}
                      >
                        {getProductCategoryLabel(p.category)}
                      </Box>
                    </Box>
                    <CardTitle>{p.name}</CardTitle>
                    <ProductPriceRow price={p.price} paddingTop={{ xs: 1.5, sm: 2 }} />
                  </Box>
                  </Box>
                </ProductCardFrame>
              </Link>
            );
          })}
        </Box>
      </SectionContainer>
    </Box>
  );
};

export default ProductsGrid;
