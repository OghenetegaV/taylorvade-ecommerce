// src/app/api/admin/orders/[id]/route.ts
import { NextRequest, NextResponse, after } from "next/server";
import prisma from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";
import { sendOrderStatusEmail, notifyOrderStatus } from "@/lib/email";

const TRANSITIONS: Record<string, string[]> = {
  PENDING:    ["PAID","CANCELLED"],
  PAID:       ["PROCESSING","CANCELLED"],
  PROCESSING: ["SHIPPED","CANCELLED"],
  SHIPPED:    ["DELIVERED"],
};

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard instanceof NextResponse) return guard;
  const { id } = await params;
  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      profile: { select: { id: true, fullName: true, email: true, phone: true } },
      address: true,
      items: {
        include: {
          product: { select: { name: true, slug: true, images: { where: { isPrimary: true }, take: 1 } } },
          variant: { select: { colorLabel: true, colorHex: true, size: true, sku: true } },
        },
      },
    },
  });
  if (!order) return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
  return NextResponse.json({ success: true, data: order });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard instanceof NextResponse) return guard;
  try {
    const { id } = await params;
    const { status } = await req.json();
    if (!status) return NextResponse.json({ success: false, error: "status required" }, { status: 400 });

    const order = await prisma.order.findUnique({ where: { id } });
    if (!order) return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });

    const allowed = TRANSITIONS[order.status] ?? [];
    if (!allowed.includes(status)) {
      return NextResponse.json(
        { success: false, error: `Cannot move from ${order.status} to ${status}` },
        { status: 422 }
      );
    }

    // Conditional on the old status so two admins clicking at once can't both
    // apply (and email) the same change.
    const claimed = await prisma.order.updateMany({ where: { id, status: order.status }, data: { status } });
    if (claimed.count === 0) {
      return NextResponse.json({ success: false, error: "This order was just updated — refresh and try again." }, { status: 409 });
    }
    const updated = await prisma.order.findUnique({ where: { id } });

    // Customer email for shipped / delivered / cancelled, plus a team alert.
    const by = guard.profile.fullName || guard.profile.email;
    after(async () => {
      await Promise.allSettled([
        sendOrderStatusEmail(id, status).catch(e => console.error("[Order status] customer email failed:", e)),
        notifyOrderStatus(id, order.status, status, by).catch(e => console.error("[Order status] store alert failed:", e)),
      ]);
    });
    return NextResponse.json({ success: true, data: updated });
  } catch (e) {
    return NextResponse.json({ success: false, error: "Update failed" }, { status: 500 });
  }
}
