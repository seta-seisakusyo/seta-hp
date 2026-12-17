import { NextRequest, NextResponse } from "next/server";
import { getPrismaClient } from "@/lib/db";
import { Prisma } from "@prisma/client";
import {
  badRequestResponse,
  conflictResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/api-response";
import {
  handleApiError,
  isErrorResponse,
  parseEditorJson,
} from "@/lib/api-utils";
import { ProductCreateSchema, ProductUpdateSchema } from "@/lib/validation";
import {
  deleteManagedResource,
  getPublishedListParams,
} from "@/lib/managed-resource-route";
import { collectImageUrls, deleteUnusedUploadedFiles } from "@/lib/uploaded-files";
import { revalidateProductPages } from "@/lib/cache-tags";
import { hasPendingSleeveImageRefs, toSleeveData } from "@/lib/product-sleeve";

// 商品一覧取得（公開用）
export async function GET(req: NextRequest) {
  try {
    const prisma = getPrismaClient();
    const params = await getPublishedListParams(req);
    if (isErrorResponse(params)) return params;
    const { includeUnpublished, page, limit, skip } = params;

    const where = includeUnpublished ? {} : { isPublished: true };
    const [products, total] = await Promise.all([
      prisma.product.findMany({
        where,
        select: {
          id: true,
          name: true,
          description: true,
          price: true,
          category: true,
          tags: true,
          images: true,
          stock: true,
          isPublished: true,
          isHeroImage: true,
          purchaseUrl: true,
          amazonUrl: true,
          seoKeywords: true,
          metaDescription: true,
          sleeve: true,
          designerDesignId: true,
          designerUrl: true,
          // 管理画面の編集で、取得した時点の版として送り返す（#460）
          updatedAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: limit,
        skip,
      }),
      prisma.product.count({ where }),
    ]);

    return NextResponse.json({ products, total, page, limit });
  } catch (error) {
    return handleApiError(error, { log: "商品取得エラー", message: "商品の取得に失敗しました" });
  }
}

// 商品作成
export async function POST(req: NextRequest) {
  try {
    const parsed = await parseEditorJson(req, ProductCreateSchema);
    if (isErrorResponse(parsed)) return parsed;
    const prisma = getPrismaClient();
    const {
      name,
      description,
      price,
      category,
      tags,
      images,
      stock,
      isPublished,
      isHeroImage,
      purchaseUrl,
      amazonUrl,
      seoKeywords,
      metaDescription,
      sleeve,
    } = parsed;
    // "file:番号" は設計ツール連携の同じリクエストで送る画像を指す。管理画面からは受け付けない。
    if (hasPendingSleeveImageRefs(sleeve)) {
      return badRequestResponse("スリーブの画像はアップロードしてから指定してください");
    }

    await prisma.product.create({
      data: {
        name,
        description,
        price,
        category,
        tags: tags ?? "",
        images: images ?? Prisma.JsonNull,
        stock: stock || "在庫あり",
        isPublished: isPublished !== false,
        isHeroImage: isHeroImage === true,
        purchaseUrl: purchaseUrl ?? null,
        amazonUrl: amazonUrl ?? null,
        seoKeywords: seoKeywords ?? null,
        metaDescription: metaDescription ?? null,
        sleeve: toSleeveData(sleeve),
      },
      select: { id: true },
    });

    revalidateProductPages();

    return successResponse();
  } catch (error) {
    return handleApiError(error, { log: "商品作成エラー", message: "商品の作成に失敗しました" });
  }
}

const UPDATE_CONFLICT_MESSAGE =
  "この商品は、編集を始めた後にほかの画面または設計ツールで更新されています。" +
  "上書きを防ぐため保存していません（入力内容はそのまま残っています）。" +
  "一覧を再取得しています。必要な入力を控えてからダイアログを閉じ、一覧で最新の内容を確認してから編集し直してください。";

/**
 * 商品更新。
 * 編集を始めた時点の更新日時（expectedUpdatedAt）と DB が一致するときだけ更新する（#460）。
 * 一致しなければ、別タブや設計ツールでの変更を古いフォームで巻き戻さないよう 409 で止め、
 * 画像の後片付けもしない（古いフォームの画像を「使われなくなった」と判断して消さないため）。
 */
export async function PUT(req: NextRequest) {
  try {
    const parsed = await parseEditorJson(req, ProductUpdateSchema);
    if (isErrorResponse(parsed)) return parsed;
    const prisma = getPrismaClient();
    const {
      id,
      expectedUpdatedAt,
      name,
      description,
      price,
      category,
      tags,
      images,
      stock,
      isPublished,
      isHeroImage,
      purchaseUrl,
      amazonUrl,
      seoKeywords,
      metaDescription,
      sleeve,
    } = parsed;
    // "file:番号" は設計ツール連携の同じリクエストで送る画像を指す。管理画面からは受け付けない。
    if (hasPendingSleeveImageRefs(sleeve)) {
      return badRequestResponse("スリーブの画像はアップロードしてから指定してください");
    }

    // 版の確認と、使われなくなった画像の後片付けのために旧値を読む。
    const existing = await prisma.product.findUnique({
      where: { id },
      select: { images: true, sleeve: true, updatedAt: true },
    });
    if (!existing) {
      return notFoundResponse("指定された商品が見つかりません");
    }
    if (existing.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      return conflictResponse(UPDATE_CONFLICT_MESSAGE);
    }

    // 読んでから書くまでの間の更新も見逃さないよう、版を更新の条件にも入れる。
    const { count } = await prisma.product.updateMany({
      where: { id, updatedAt: existing.updatedAt },
      data: {
        name,
        description,
        price,
        category,
        tags,
        images: images !== undefined ? (images ?? Prisma.JsonNull) : undefined,
        stock,
        isPublished,
        isHeroImage,
        purchaseUrl,
        amazonUrl,
        seoKeywords,
        metaDescription,
        sleeve: toSleeveData(sleeve, existing.sleeve),
      },
    });
    if (count === 0) {
      return conflictResponse(UPDATE_CONFLICT_MESSAGE);
    }

    if (images !== undefined || sleeve !== undefined) {
      await deleteUnusedUploadedFiles(prisma, collectImageUrls(existing));
    }

    revalidateProductPages();

    return successResponse();
  } catch (error) {
    return handleApiError(error, {
      log: "商品更新エラー",
      message: "商品の更新に失敗しました",
      notFoundMessage: "指定された商品が見つかりません",
    });
  }
}

// 商品削除
export async function DELETE(req: NextRequest) {
  return deleteManagedResource(req, {
    deleteById: (id) =>
      getPrismaClient().product.delete({ where: { id }, select: { images: true, sleeve: true } }),
    afterDelete: async (existing) => {
      await deleteUnusedUploadedFiles(getPrismaClient(), collectImageUrls(existing));
      revalidateProductPages();
    },
    notFoundMessage: "指定された商品が見つかりません",
    errorLog: "商品削除エラー",
    errorMessage: "商品の削除に失敗しました",
  });
}
