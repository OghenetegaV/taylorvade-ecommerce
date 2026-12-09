// src/app/api/stock-alerts/route.ts
// POST { productId, variantId?, email } — "Notify me when available".
// The shopper is emailed automatically when the item is back in stock
// (src/lib/emails/jobs.ts processStockAlerts); the team gets an alert now.

import { NextRequest, NextResponse, after } from "next/server";
import prisma from "@/lib/prisma";
import { notifyStockAlertRequest } from "@/lib/email";

export async function POST(req: NextRequest) {
  try {
    const { productId, variantId, email } = await req.json();
    const clean = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || clean.length > 200) {
      return NextResponse.json({ success: false, error: "Please enter a valid email address." }, { status: 400 });
    }
    if (typeof productId !== "string") {
      return NextResponse.json({ success: false, error: "Missing product." }, { status: 400 });
    }

    const product = await prisma.product.findFirst({
      where: { id: productId, isPublished: true },
      select: { id: true, variants: { select: { id: true } } },
    });
    if (!product) return NextResponse.json({ success: false, error: "Product not found." }, { status: 404 });
    const vId = typeof variantId === "string" && product.variants.some(v => v.id === variantId) ? variantId : null;

    // One open request per person per item.
    const existing = await prisma.stockAlert.findFirst({
      where: { email: clean, productId, variantId: vId, notifiedAt: null },
    });
    if (existing) return NextResponse.json({ success: true, message: "You're already on the list for this." });

    const alert = await prisma.stockAlert.create({ data: { email: clean, productId, variantId: vId } });
    after(() => notifyStockAlertRequest(alert.id).catch(e => console.error("[Stock alert] notify failed:", e)));

    return NextResponse.json({ success: true, message: "We'll email you as soon as it's back." });
  } catch (e) {
    console.error("[Stock alert] failed:", e);
    return NextResponse.json({ success: false, error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
