// src/lib/emails/store.ts
// Alerts to the Taylor Vade team inbox(es) in STORE_NOTIFICATION_EMAIL
// (comma-separated), so managers see what happens on the site without opening
// the dashboard. Every function no-ops when no inbox is configured.

import prisma from "@/lib/prisma";
import {
  C, siteUrl, esc, money, orderRef, lagosDate, button, eyebrow, heading, para,
  details, itemRows, totals, layout, sendMail, storeRecipients,
} from "./core";
import { loadOrder, orderLineItems, orderTotals } from "./customer";

async function sendStore(subject: string, preheader: string, body: string) {
  const to = storeRecipients();
  if (!to.length) return;
  await sendMail({ to, subject, html: layout({ preheader, body, internal: true }) });
}

const SOURCE_LABEL: Record<string, string> = {
  "launch-popup": "Launch waitlist page",
  website:        "Website newsletter",
  checkout:       "Checkout opt-in",
};

// ── Orders ───────────────────────────────────────────────────────────────────
/** Order lines with the SKU added, which the team needs for picking. */
function withSku(order: NonNullable<Awaited<ReturnType<typeof loadOrder>>>) {
  const lines = orderLineItems(order);
  return order.items.map((i, n) => ({
    ...lines[n],
    detail: `${i.variant.colorLabel} · Size ${i.variant.size} · SKU ${i.variant.sku}`,
  }));
}

export async function notifyNewOrder(orderId: string) {
  const order = await loadOrder(orderId);
  if (!order) return;
  const ref = orderRef(order.id);
  const a = order.address;
  await sendStore(
    `🛍 New order #${ref} — ${money(order.totalAmount, order.currency)}`,
    `${order.profile.fullName || order.profile.email} just paid ${money(order.totalAmount, order.currency)}.`,
    `
      ${eyebrow("New paid order")}
      ${heading(`#${ref} · ${money(order.totalAmount, order.currency)}`)}
      ${details([
        ["Customer", `${esc(order.profile.fullName || "—")}<br>${esc(order.profile.email)}<br>${esc(a.phone)}`],
        ["Deliver to", [a.fullName, a.addressLine1, a.addressLine2, `${a.city}, ${a.state}`, a.country].filter(Boolean).map(esc).join("<br>")],
        ["Paid", lagosDate(order.updatedAt)],
        ...(order.discountCode ? [["Code used", esc(order.discountCode)] as [string, string]] : []),
        ...(order.notes ? [["Customer note", esc(order.notes)] as [string, string]] : []),
      ])}
      <div style="height:14px;"></div>
      ${itemRows(withSku(order))}
      ${totals(orderTotals(order))}
      ${button(siteUrl(`/admin/orders`), "Open orders")}`,
  );
}

const STATUS_COPY: Record<string, string> = {
  PROCESSING: "is being processed",
  SHIPPED:    "was marked as shipped — the customer has been emailed",
  DELIVERED:  "was marked as delivered — the customer has been emailed",
  CANCELLED:  "was cancelled",
  PAID:       "was marked as paid",
};

export async function notifyOrderStatus(orderId: string, from: string, to: string, by?: string | null) {
  const order = await loadOrder(orderId);
  if (!order) return;
  const ref = orderRef(order.id);
  const paidCancelled = to === "CANCELLED" && order.paymentStatus === "SUCCESS";
  await sendStore(
    `Order #${ref}: ${from} → ${to}`,
    `Order #${ref} ${STATUS_COPY[to] ?? `moved to ${to}`}.`,
    `
      ${eyebrow("Order update")}
      ${heading(`#${ref} is now ${to.toLowerCase()}`)}
      ${para(`Order #${ref} ${STATUS_COPY[to] ?? `moved to ${to}`}.`)}
      ${paidCancelled ? para(`<strong style="color:#b42318;">This order was paid (${esc(money(order.totalAmount, order.currency))}). Remember to refund the customer in Paystack.</strong> They&rsquo;ve been told a refund is on its way.`) : ""}
      ${details([
        ["Status", `${esc(from)} → <strong>${esc(to)}</strong>`],
        ["Customer", `${esc(order.profile.fullName || "—")}<br>${esc(order.profile.email)}`],
        ["Total", esc(money(order.totalAmount, order.currency))],
        ...(by ? [["Changed by", esc(by)] as [string, string]] : []),
        ["When", lagosDate(new Date())],
      ])}
      <div style="height:14px;"></div>
      ${button(siteUrl(`/admin/orders`), "Open orders")}`,
  );
}

export async function notifyPaymentFailed(orderId: string, reason: string) {
  const order = await loadOrder(orderId);
  if (!order) return;
  const ref = orderRef(order.id);
  await sendStore(
    `⚠ Payment failed — order #${ref}`,
    `A payment of ${money(order.totalAmount, order.currency)} did not go through.`,
    `
      ${eyebrow("Payment failed")}
      ${heading(`#${ref} was not paid`)}
      ${para(`${esc(reason)}. The customer was not charged and will get a reminder to complete their order. You may want to reach out personally.`)}
      ${details([
        ["Customer", `${esc(order.profile.fullName || "—")}<br>${esc(order.profile.email)}<br>${esc(order.address.phone)}`],
        ["Amount", esc(money(order.totalAmount, order.currency))],
        ["When", lagosDate(new Date())],
      ])}
      <div style="height:14px;"></div>
      ${itemRows(orderLineItems(order))}`,
  );
}

/** After a sale: warn about variants that are low (≤ 3) or sold out. */
export async function notifyLowStock(variantIds: string[]) {
  if (!variantIds.length) return;
  const low = await prisma.productVariant.findMany({
    where: { id: { in: variantIds }, stockQuantity: { lte: 3 } },
    include: { product: { select: { name: true, images: { where: { isPrimary: true }, take: 1, select: { url: true } } } } },
    orderBy: { stockQuantity: "asc" },
  });
  if (!low.length) return;
  const soldOut = low.filter(v => v.stockQuantity <= 0).length;
  await sendStore(
    soldOut ? `⚠ Sold out: ${low.filter(v => v.stockQuantity <= 0).map(v => `${v.product.name} ${v.size}`).join(", ")}`
            : `Low stock: ${low.map(v => `${v.product.name} ${v.size}`).join(", ")}`,
    `${low.length} item${low.length > 1 ? "s are" : " is"} running low after a sale.`,
    `
      ${eyebrow("Stock alert")}
      ${heading(soldOut ? "Something just sold out." : "Stock is running low.")}
      ${para("After the latest sale, these sizes are low or gone. Restock them in Inventory &mdash; anyone who tapped &ldquo;Notify me&rdquo; is emailed automatically when stock is back.")}
      ${itemRows(low.map(v => ({
        name: v.product.name,
        detail: `${v.colorLabel} · Size ${v.size} · SKU ${v.sku}`,
        image: v.product.images[0]?.url ?? null,
        price: v.stockQuantity <= 0 ? "SOLD OUT" : `${v.stockQuantity} left`,
      })))}
      ${button(siteUrl("/admin/inventory"), "Open inventory")}`,
  );
}

// ── People ───────────────────────────────────────────────────────────────────
export async function notifyNewSubscriber(email: string, source: string, earlyAccess: boolean) {
  const [total, waitlist] = await Promise.all([
    prisma.newsletterSubscriber.count(),
    prisma.newsletterSubscriber.count({ where: { earlyAccess: true } }),
  ]);
  await sendStore(
    `New ${earlyAccess ? "waitlist" : "newsletter"} signup — ${email}`,
    `${email} joined via ${SOURCE_LABEL[source] ?? source}. ${total} subscribers in total.`,
    `
      ${eyebrow(earlyAccess ? "New waitlist signup" : "New subscriber")}
      ${heading(esc(email))}
      ${details([
        ["Signed up via", esc(SOURCE_LABEL[source] ?? source)],
        ["Welcome code", "Sent automatically by email"],
        ["Total subscribers", String(total)],
        ["On the waitlist", String(waitlist)],
        ["When", lagosDate(new Date())],
      ])}
      <div style="height:14px;"></div>
      ${button(siteUrl("/admin/subscribers"), "View subscribers")}`,
  );
}

export async function notifyNewAccount(email: string, name: string | null) {
  await sendStore(
    `New customer account — ${name || email}`,
    `${name || email} just created an account.`,
    `
      ${eyebrow("New account")}
      ${heading(esc(name || email))}
      ${details([
        ["Name", esc(name || "—")],
        ["Email", esc(email)],
        ["When", lagosDate(new Date())],
      ])}`,
  );
}

// ── Engagement ───────────────────────────────────────────────────────────────
export async function notifyNewReview(reviewId: string) {
  const r = await prisma.review.findUnique({
    where: { id: reviewId },
    include: { product: { select: { name: true, slug: true } } },
  });
  if (!r) return;
  const stars = "★".repeat(r.rating) + "☆".repeat(5 - r.rating);
  await sendStore(
    `${r.rating <= 2 ? "⚠ " : ""}New ${r.rating}★ review — ${r.product.name}`,
    `${r.authorName}: "${r.title ?? r.body.slice(0, 60)}"`,
    `
      ${eyebrow(`New review${r.verifiedBuyer ? " · Verified buyer" : ""}`)}
      ${heading(r.product.name)}
      <p style="margin:0 0 12px;font-size:20px;letter-spacing:3px;color:${C.tan};">${stars}</p>
      ${r.title ? para(`<strong style="color:${C.ink};">${esc(r.title)}</strong>`) : ""}
      ${para(esc(r.body).replace(/\n/g, "<br>"))}
      ${details([
        ["By", `${esc(r.authorName)}${r.authorLocation ? `, ${esc(r.authorLocation)}` : ""}`],
        ["When", lagosDate(r.createdAt)],
      ])}
      ${r.rating <= 2 ? para("Low ratings deserve a quick personal follow-up.", { small: true }) : ""}
      ${button(siteUrl(`/products/${r.product.slug}#reviews`), "See it on the site")}`,
  );
}

export async function notifyStockAlertRequest(alertId: string) {
  const a = await prisma.stockAlert.findUnique({
    where: { id: alertId },
    include: {
      product: { select: { id: true, name: true, images: { where: { isPrimary: true }, take: 1, select: { url: true } } } },
      variant: { select: { colorLabel: true, size: true } },
    },
  });
  if (!a) return;
  const waiting = await prisma.stockAlert.count({ where: { productId: a.productId, notifiedAt: null } });
  const what = a.variant ? `${a.variant.colorLabel} · Size ${a.variant.size}` : "Any size";
  await sendStore(
    `Restock request — ${a.product.name}${a.variant ? ` (${a.variant.size})` : ""}`,
    `${waiting} ${waiting === 1 ? "person is" : "people are"} waiting for ${a.product.name}.`,
    `
      ${eyebrow("Someone wants this back")}
      ${heading(a.product.name)}
      ${para(`<strong style="color:${C.ink};">${waiting}</strong> ${waiting === 1 ? "person is" : "people are"} now waiting for this product to come back. They&rsquo;ll be emailed automatically as soon as you restock.`)}
      ${itemRows([{ name: a.product.name, detail: what, image: a.product.images[0]?.url ?? null }])}
      ${details([["Requested by", esc(a.email)], ["When", lagosDate(a.createdAt)]])}
      <div style="height:14px;"></div>
      ${button(siteUrl("/admin/inventory"), "Open inventory")}`,
  );
}

// ── Automated campaigns ──────────────────────────────────────────────────────
export async function notifyCampaignSummary(title: string, lines: [string, string][]) {
  await sendStore(
    title,
    lines.map(([k, v]) => `${k}: ${v}`).join(" · "),
    `
      ${eyebrow("Automated emails")}
      ${heading(title)}
      ${details(lines.map(([k, v]) => [k, esc(v)]))}`,
  );
}
