// src/app/api/admin/products/[id]/route.ts
import { NextRequest, NextResponse, after } from "next/server";
import { processStockAlerts } from "@/lib/emails/jobs";
import prisma from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";
import type { Prisma } from "@/generated/prisma/client";
import { pickPrimaryIndex } from "@/lib/media";

const TRANSITIONS: Record<string, string[]> = {
  PENDING:    ["PAID","CANCELLED"], PAID: ["PROCESSING","CANCELLED"],
  PROCESSING: ["SHIPPED","CANCELLED"], SHIPPED: ["DELIVERED"],
};

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard instanceof NextResponse) return guard;
  const { id } = await params;
  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      categories: true,
      variants:   {
        orderBy: [{ colorLabel: "asc" }, { size: "asc" }],
        include: { _count: { select: { orderItems: true } } },
      },
      images:     { orderBy: { position: "asc" } },
    },
  });
  if (!product) return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
  return NextResponse.json({ success: true, data: product });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard instanceof NextResponse) return guard;
  try {
    const { id } = await params;
    const body   = await req.json();

    const updateData: any = {};
    if (body.name            !== undefined) updateData.name            = body.name;
    if (body.type            !== undefined) updateData.type            = body.type;
    if (body.description     !== undefined) updateData.description     = body.description     || null;
    if (body.editorNotes     !== undefined) updateData.editorNotes     = body.editorNotes     || null;
    if (body.sizeFit         !== undefined) updateData.sizeFit         = body.sizeFit         || null;
    if (body.deliveryReturns !== undefined) updateData.deliveryReturns = body.deliveryReturns || null;
    if (body.basePrice       !== undefined) updateData.basePrice       = parseFloat(body.basePrice);
    if (body.genders         !== undefined) {
      updateData.genders = body.genders.length ? body.genders : ["UNISEX"];
      // Deprecated single gender column, kept in sync until dropped.
      updateData.gender = updateData.genders[0];
    }
    if (body.categoryIds     !== undefined) {
      updateData.categories = { set: body.categoryIds.map((id: string) => ({ id })) };
      // Deprecated single category column, kept in sync until dropped.
      if (body.categoryIds[0]) updateData.categoryId = body.categoryIds[0];
    }
    if (body.isNew           !== undefined) updateData.isNew           = body.isNew;
    if (body.isFeatured      !== undefined) updateData.isFeatured      = body.isFeatured;
    if (body.isPublished     !== undefined) updateData.isPublished     = body.isPublished;

    const variants: VariantInput[] | undefined = Array.isArray(body.variants) ? body.variants : undefined;
    const images:   ImageInput[]   | undefined = Array.isArray(body.images)   ? body.images   : undefined;
    if (variants && variants.length === 0) {
      return NextResponse.json({ success: false, error: "A product needs at least one variant." }, { status: 400 });
    }
    if (images && images.length === 0) {
      return NextResponse.json({ success: false, error: "A product needs at least one image." }, { status: 400 });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const product = await tx.product.update({ where: { id }, data: updateData });
      if (variants) await syncVariants(tx, id, variants);
      if (images)   await syncImages(tx, id, images, product.name);
      return product;
    });
    // Stock may have come back (or the product was just published) → email
    // anyone waiting on "Notify me". Cheap no-op when nobody is.
    after(() => processStockAlerts().catch(e => console.error("[Product update] stock alerts failed:", e)));
    return NextResponse.json({ success: true, data: updated });
  } catch (e: any) {
    if (e instanceof UserError) {
      return NextResponse.json({ success: false, error: e.message }, { status: 400 });
    }
    if (e?.code === "P2002") {
      return NextResponse.json(
        { success: false, error: "One of the SKUs is already used by another variant. Make each SKU unique." },
        { status: 409 },
      );
    }
    return NextResponse.json({ success: false, error: e.message ?? "Update failed" }, { status: 500 });
  }
}

// ── Variant / image sync ─────────────────────────────────────────────────────
// The edit page sends the full list it wants to end up with. Rows with an id
// are updated, rows without one are created, and existing rows missing from
// the list are removed. A variant that has been ordered can't be removed (order
// history points at it); the edit page blocks that and so does this.

type Tx = Prisma.TransactionClient;

interface VariantInput {
  id?: string;
  colorLabel: string;
  colorHex?: string | null;
  size: string;
  sku: string;
  stockQuantity: number | string;
}
interface ImageInput {
  id?: string;
  url: string;
  isPrimary?: boolean;
}

class UserError extends Error {}

async function syncVariants(tx: Tx, productId: string, input: VariantInput[]) {
  const existing = await tx.productVariant.findMany({
    where:  { productId },
    select: { id: true, colorLabel: true, size: true, _count: { select: { orderItems: true } } },
  });
  const existingIds = new Set(existing.map(v => v.id));
  const keepIds     = new Set(input.filter(v => v.id).map(v => v.id!));

  for (const v of input) {
    if (v.id && !existingIds.has(v.id)) throw new UserError("A variant no longer exists. Reload the page and try again.");
    if (!v.colorLabel?.trim() || !v.size?.trim() || !v.sku?.trim()) {
      throw new UserError("Every variant needs a colour, size and SKU.");
    }
  }

  const removed = existing.filter(v => !keepIds.has(v.id));
  const ordered = removed.find(v => v._count.orderItems > 0);
  if (ordered) {
    throw new UserError(
      `${ordered.colorLabel} / ${ordered.size} has been ordered before, so it can't be removed. Set its stock to 0 instead.`,
    );
  }
  if (removed.length) {
    const ids = removed.map(v => v.id);
    await tx.cartItem.deleteMany({ where: { variantId: { in: ids } } });
    await tx.productImage.updateMany({ where: { variantId: { in: ids } }, data: { variantId: null } });
    await tx.productVariant.deleteMany({ where: { id: { in: ids } } });
  }

  for (const v of input) {
    const data = {
      colorLabel:    v.colorLabel.trim(),
      colorHex:      v.colorHex || null,
      size:          v.size.trim(),
      sku:           v.sku.trim(),
      stockQuantity: Math.max(0, parseInt(String(v.stockQuantity)) || 0),
    };
    if (v.id) await tx.productVariant.update({ where: { id: v.id }, data });
    else      await tx.productVariant.create({ data: { ...data, productId } });
  }
}

async function syncImages(tx: Tx, productId: string, input: ImageInput[], productName: string) {
  const existing    = await tx.productImage.findMany({ where: { productId }, select: { id: true } });
  const existingIds = new Set(existing.map(i => i.id));
  const keepIds     = new Set(input.filter(i => i.id).map(i => i.id!));

  for (const img of input) {
    if (img.id && !existingIds.has(img.id)) throw new UserError("An image no longer exists. Reload the page and try again.");
    if (!img.url?.trim()) throw new UserError("Every image needs a URL.");
  }

  const removedIds = existing.filter(i => !keepIds.has(i.id)).map(i => i.id);
  if (removedIds.length) await tx.productImage.deleteMany({ where: { id: { in: removedIds } } });

  // Exactly one primary, and it must be a photo (it's the thumbnail everywhere).
  const primaryIdx = pickPrimaryIndex(input);
  if (primaryIdx < 0) throw new UserError("Add at least one photo — the main image can't be a video.");

  for (const [position, img] of input.entries()) {
    const data = { url: img.url.trim(), position, isPrimary: position === primaryIdx };
    if (img.id) await tx.productImage.update({ where: { id: img.id }, data });
    else        await tx.productImage.create({ data: { ...data, productId, altText: productName } });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard instanceof NextResponse) return guard;
  const { id } = await params;

  const product = await prisma.product.findUnique({ where: { id } });
  if (!product) return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });

  const orderedCount = await prisma.orderItem.count({
    where: { productId: id, order: { paymentStatus: "SUCCESS" } },
  });

  if (orderedCount > 0) {
    await prisma.product.update({ where: { id }, data: { isPublished: false } });
    return NextResponse.json({ success: true, message: "Unpublished (has orders)", action: "unpublished" });
  }

  await prisma.product.delete({ where: { id } });
  return NextResponse.json({ success: true, message: "Deleted", action: "deleted" });
}
