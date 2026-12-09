// src/app/api/checkout/verify/route.ts
// v2 — Paystack only. GET ?reference=<orderId>
// Verifies the transaction, then idempotently: marks the order PAID, decrements
// variant stock, clears the cart, sends the confirmation email. Safe to call
// repeatedly and safe alongside the Paystack webhook (both check status first).

import { NextRequest, NextResponse, after } from "next/server";
import prisma from "@/lib/prisma";
import { getServerUser } from "@/lib/supabase/server";
import {
  sendOrderConfirmationEmail, sendOrderNotificationEmail, notifyLowStock, notifyPaymentFailed,
} from "@/lib/email";
import { claim, money } from "@/lib/emails/core";

export async function GET(req: NextRequest) {
  try {
    const user = await getServerUser();

    const reference = req.nextUrl.searchParams.get("reference");
    if (!reference) {
      return NextResponse.json({ success: false, error: "Missing reference" }, { status: 400 });
    }

    // Logged-in shoppers can only verify their own orders. Guest orders have no
    // account to check against — the unguessable order id (delivered only via the
    // Paystack redirect back to this browser) is the capability that proves access.
    const order = await prisma.order.findFirst({
      where: user ? { id: reference, profileId: user.id } : { id: reference },
      include: {
        items: { include: { product: { select: { name: true } }, variant: true } },
      },
    });
    if (!order) {
      return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
    }

    // Already settled (webhook may have won the race) — just report it.
    if (order.paymentStatus === "SUCCESS") {
      return NextResponse.json({ success: true, data: shape(order) });
    }

    // ── Verify with Paystack ─────────────────────────────────────
    const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` },
    });
    const data = await res.json();
    if (!data.status) {
      return NextResponse.json({ success: false, error: "Could not reach Paystack" }, { status: 502 });
    }

    const paid         = data.data.status === "success";
    const amountKobo   = Number(data.data.amount);
    const expectedKobo = Math.round(Number(order.totalAmount) * 100);

    if (!paid || amountKobo < expectedKobo) {
      await prisma.order.update({
        where: { id: order.id },
        data: { paymentStatus: "FAILED" },
      });
      const reason = paid
        ? `Paystack received ${money(amountKobo / 100)} but the order total is ${money(Number(order.totalAmount))}`
        : `Paystack reported the payment as "${data.data.status}"`;
      after(async () => {
        if (await claim("payment-failed", order.id)) {
          await notifyPaymentFailed(order.id, reason).catch(e => console.error("[Email] payment-failed alert:", e));
        }
      });
      return NextResponse.json({
        success: false,
        error: paid ? "Payment amount mismatch" : "Payment was not successful",
        data: { status: "FAILED" },
      });
    }

    // ── Settle (idempotent transaction) ──────────────────────────
    // The conditional update is an atomic claim: only one of this route and the
    // Paystack webhook can flip the order to SUCCESS, and only that one
    // decrements stock and sends the emails.
    const settledNow = await prisma.$transaction(async tx => {
      const claim = await tx.order.updateMany({
        where: { id: order.id, paymentStatus: { not: "SUCCESS" } },
        data:  { paymentStatus: "SUCCESS", status: "PAID" },
      });
      if (claim.count === 0) return false; // webhook already settled it

      for (const item of order.items) {
        await tx.productVariant.update({
          where: { id: item.variantId },
          data: { stockQuantity: { decrement: item.quantity } },
        });
      }
      await tx.cartItem.deleteMany({ where: { profileId: order.profileId } });
      return true;
    });

    // after() keeps the function alive until the emails send; failures are logged only.
    if (settledNow) {
      after(async () => {
        await Promise.allSettled([
          sendOrderConfirmationEmail(order.id).catch((e) => console.error("[Email] confirmation failed:", e)),
          sendOrderNotificationEmail(order.id).catch((e) => console.error("[Email] notification failed:", e)),
          notifyLowStock(order.items.map(i => i.variantId)).catch((e) => console.error("[Email] low-stock alert failed:", e)),
        ]);
      });
    }

    return NextResponse.json({ success: true, data: shape(order) });
  } catch (e) {
    console.error("checkout/verify:", e);
    return NextResponse.json({ success: false, error: "Verification failed" }, { status: 500 });
  }
}

/** Shape consumed by the confirm page (receipt UI + GA4 purchase event). */
function shape(order: {
  id: string; totalAmount: unknown; currency: string;
  items: { quantity: number; unitPrice: unknown; product: { name: string } }[];
}) {
  return {
    status: "PAID",
    orderId: order.id,
    total: Number(order.totalAmount),
    currency: order.currency,
    items: order.items.map(i => ({
      name: i.product.name,
      quantity: i.quantity,
      price: Number(i.unitPrice),
    })),
  };
}
