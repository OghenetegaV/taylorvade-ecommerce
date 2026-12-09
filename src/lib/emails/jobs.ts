// src/lib/emails/jobs.ts
// Scheduled / follow-up emails. runEmailJobs() is safe to run any time and as
// often as you like: every send is recorded in email_logs (kind + key) so
// nothing goes out twice, and each job only looks at recent activity.
//
// Triggered by: the daily Vercel cron (/api/cron/emails), and by site traffic
// via maybeRunEmailJobs() — at most once per 15 minutes across all servers.

import prisma from "@/lib/prisma";
import { getLaunchAt, isPreLaunch } from "@/lib/launch";
import { claim, money, siteUrl, sendOnce, type LineItem } from "./core";
import {
  loadOrder, launchEmail, checkoutReminderEmail, cartReminderEmail,
  reviewRequestEmail, backInStockEmail, canMarketTo,
} from "./customer";
import { notifyCampaignSummary } from "./store";

const HOUR = 3600_000;
const DAY  = 24 * HOUR;

// Gmail allows ~500 messages/day; keep each run well under that.
const LAUNCH_BATCH = 60;

type Result = Record<string, number>;

async function safely(name: string, fn: () => Promise<Result>): Promise<Result> {
  try { return await fn(); }
  catch (e) { console.error(`[Email jobs] ${name} failed:`, e); return { error: 1 }; }
}

export async function runEmailJobs() {
  return {
    launch:          await safely("launch", launchCampaign),
    checkoutReminder: await safely("checkout reminders", checkoutReminders),
    cartReminder:    await safely("cart reminders", cartReminders),
    reviewRequest:   await safely("review requests", reviewRequests),
    backInStock:     await safely("back in stock", processStockAlerts),
  };
}

let lastAttempt = 0;
/** Cheap enough to call on every request: runs the jobs at most every 15 min. */
export async function maybeRunEmailJobs() {
  const now = Date.now();
  if (now - lastAttempt < 5 * 60_000) return;   // per-server throttle
  lastAttempt = now;
  const bucket = Math.floor(now / (15 * 60_000));
  if (!(await claim("job", `run-${bucket}`).catch(() => false))) return; // another server has it
  await runEmailJobs();
}

// ── Launch announcement to everyone who signed up before launch ──────────────
async function launchCampaign(): Promise<Result> {
  if (isPreLaunch()) return { waiting: 1 };
  const launchAt = getLaunchAt();

  const [subs, alreadySent] = await Promise.all([
    prisma.newsletterSubscriber.findMany({
      where: { createdAt: { lt: launchAt } },
      select: { email: true, couponCode: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.emailLog.findMany({ where: { kind: { in: ["launch", "launch-skipped"] } }, select: { key: true } }),
  ]);
  const done = new Set(alreadySent.map(r => r.key));
  const pending = subs.filter(s => !done.has(s.email));

  let sent = 0, skipped = 0, failed = 0;
  for (const s of pending.slice(0, LAUNCH_BATCH)) {
    if (!(await canMarketTo(s.email))) { await claim("launch-skipped", s.email, s.email); skipped++; continue; }
    const code = s.couponCode && !(await couponUsed(s.couponCode)) ? s.couponCode : null;
    const r = await sendOnce("launch", s.email, { to: s.email, unsubscribeFor: s.email, ...launchEmail(s.email, code) });
    if (r === "sent") sent++; else if (r === "failed") failed++;
    await pause(400);
  }

  const remaining = pending.length - sent - skipped;
  if (remaining <= 0 && pending.length > 0 && (await claim("launch-summary", "done"))) {
    const [delivered, skippedAll] = await Promise.all([
      prisma.emailLog.count({ where: { kind: "launch" } }),
      prisma.emailLog.count({ where: { kind: "launch-skipped" } }),
    ]);
    await notifyCampaignSummary("Launch email sent to the waitlist", [
      ["People on the list", String(subs.length)],
      ["Launch emails sent", String(delivered)],
      ["Skipped (unsubscribed)", String(skippedAll)],
      ["Finished", new Date().toLocaleString("en-GB", { timeZone: "Africa/Lagos" })],
    ]).catch(e => console.error("[Email jobs] launch summary failed:", e));
  }
  return { sent, skipped, failed, remaining: Math.max(0, remaining) };
}

async function couponUsed(code: string): Promise<boolean> {
  const n = await prisma.order.count({
    where: { discountCode: { equals: code, mode: "insensitive" }, paymentStatus: "SUCCESS" },
  });
  return n > 0;
}

// ── Unfinished checkout (order created, payment not completed) ───────────────
async function checkoutReminders(): Promise<Result> {
  const now = Date.now();
  const orders = await prisma.order.findMany({
    where: {
      paymentStatus: { in: ["PENDING", "FAILED", "ABANDONED"] },
      status: { not: "CANCELLED" },
      createdAt: { gte: new Date(now - 48 * HOUR), lte: new Date(now - 1 * HOUR) },
    },
    include: { profile: { select: { email: true } } },
    orderBy: { createdAt: "desc" },
  });

  let sent = 0;
  const seen = new Set<string>();
  for (const o of orders) {
    const email = o.profile.email.toLowerCase();
    if (seen.has(email)) continue;          // newest unpaid order per person only
    seen.add(email);
    if (!(await canMarketTo(email))) continue;
    if (await paidSince(email, o.createdAt)) continue;
    if (await remindedRecently(email)) continue;
    const order = await loadOrder(o.id);
    if (!order?.items.length) continue;
    const r = await sendOnce("checkout-reminder", o.id, {
      to: email, unsubscribeFor: email, ...checkoutReminderEmail(order),
    });
    if (r === "sent") sent++;
  }
  return { sent };
}

// ── Saved bag (logged-in shoppers who never reached checkout) ────────────────
async function cartReminders(): Promise<Result> {
  const now = Date.now();
  const items = await prisma.cartItem.findMany({
    where: { profileId: { not: null }, createdAt: { gte: new Date(now - 72 * HOUR) } },
    include: {
      profile: { select: { email: true, fullName: true } },
      product: { select: { name: true, slug: true, basePrice: true, isPublished: true,
        images: { where: { isPrimary: true }, take: 1, select: { url: true } } } },
      variant: { select: { colorLabel: true, size: true, stockQuantity: true, priceOverride: true } },
    },
  });

  const byProfile = new Map<string, typeof items>();
  for (const it of items) {
    const list = byProfile.get(it.profileId!) ?? [];
    list.push(it);
    byProfile.set(it.profileId!, list);
  }

  let sent = 0;
  for (const [profileId, list] of byProfile) {
    const latest = list.reduce((m, i) => (i.createdAt > m ? i.createdAt : m), list[0].createdAt);
    if (now - latest.getTime() < 3 * HOUR) continue;           // still shopping
    const email = list[0].profile!.email.toLowerCase();
    if (!(await canMarketTo(email))) continue;
    // Went on to checkout (paid or not) after filling the bag → other emails cover it.
    const laterOrder = await prisma.order.count({ where: { profileId, createdAt: { gte: latest } } });
    if (laterOrder) continue;
    if (await remindedRecently(email)) continue;

    const lines: LineItem[] = list
      .filter(i => i.product.isPublished && i.variant.stockQuantity > 0)
      .map(i => ({
        name: i.product.name,
        detail: `${i.variant.colorLabel} · Size ${i.variant.size}`,
        quantity: i.quantity,
        price: money(Number(i.variant.priceOverride ?? i.product.basePrice) * i.quantity),
        image: i.product.images[0]?.url ?? null,
        href: siteUrl(`/products/${i.product.slug}`),
      }));
    if (!lines.length) continue;

    const r = await sendOnce("cart-reminder", `${profileId}:${latest.toISOString()}`, {
      to: email, unsubscribeFor: email, ...cartReminderEmail(email, list[0].profile!.fullName, lines),
    });
    if (r === "sent") sent++;
  }
  return { sent };
}

async function paidSince(email: string, since: Date): Promise<boolean> {
  const n = await prisma.order.count({
    where: { paymentStatus: "SUCCESS", createdAt: { gte: since },
      profile: { email: { equals: email, mode: "insensitive" } } },
  });
  return n > 0;
}

/** At most one bag/checkout nudge per person every 3 days. */
async function remindedRecently(email: string): Promise<boolean> {
  const n = await prisma.emailLog.count({
    where: { kind: { in: ["checkout-reminder", "cart-reminder"] }, recipient: email,
      createdAt: { gte: new Date(Date.now() - 3 * DAY) } },
  });
  return n > 0;
}

// ── Review request ~5 days after delivery, with recommendations ──────────────
async function reviewRequests(): Promise<Result> {
  const now = Date.now();
  const delivered = await prisma.emailLog.findMany({
    where: { kind: "order-delivered",
      createdAt: { gte: new Date(now - 21 * DAY), lte: new Date(now - 5 * DAY) } },
    select: { key: true },
  });

  let sent = 0;
  for (const { key: orderId } of delivered) {
    const order = await loadOrder(orderId);
    if (!order || order.status !== "DELIVERED") continue;
    if (!(await canMarketTo(order.profile.email))) continue;
    const r = await sendOnce("review-request", order.id, {
      to: order.profile.email, unsubscribeFor: order.profile.email,
      ...reviewRequestEmail(order, await recommendations(order.items.map(i => i.productId))),
    });
    if (r === "sent") sent++;
  }
  return { sent };
}

async function recommendations(exclude: string[]): Promise<LineItem[]> {
  const products = await prisma.product.findMany({
    where: { isPublished: true, id: { notIn: exclude }, variants: { some: { stockQuantity: { gt: 0 } } } },
    orderBy: [{ isFeatured: "desc" }, { createdAt: "desc" }],
    take: 3,
    select: { name: true, slug: true, type: true, basePrice: true,
      images: { where: { isPrimary: true }, take: 1, select: { url: true } } },
  });
  return products.map(p => ({
    name: p.name, detail: p.type, price: money(p.basePrice),
    image: p.images[0]?.url ?? null, href: siteUrl(`/products/${p.slug}`),
  }));
}

// ── Back in stock ────────────────────────────────────────────────────────────
/** Emails everyone whose requested item has stock again. Also called right
 *  after stock is updated in the admin, so alerts go out within seconds. */
export async function processStockAlerts(): Promise<Result> {
  const alerts = await prisma.stockAlert.findMany({
    where: { notifiedAt: null },
    include: {
      product: { select: { name: true, slug: true, basePrice: true, isPublished: true,
        images: { where: { isPrimary: true }, take: 1, select: { url: true } },
        variants: { select: { stockQuantity: true } } } },
      variant: { select: { colorLabel: true, size: true, stockQuantity: true, priceOverride: true } },
    },
    take: 200,
  });

  let sent = 0;
  for (const a of alerts) {
    if (!a.product.isPublished) continue;
    const inStock = a.variant ? a.variant.stockQuantity > 0 : a.product.variants.some(v => v.stockQuantity > 0);
    if (!inStock) continue;
    if (!(await canMarketTo(a.email))) {
      await prisma.stockAlert.update({ where: { id: a.id }, data: { notifiedAt: new Date() } });
      continue;
    }
    const item: LineItem = {
      name: a.product.name,
      detail: a.variant ? `${a.variant.colorLabel} · Size ${a.variant.size}` : "Now available",
      price: money(a.variant?.priceOverride ?? a.product.basePrice),
      image: a.product.images[0]?.url ?? null,
      href: siteUrl(`/products/${a.product.slug}`),
    };
    const r = await sendOnce("back-in-stock", a.id, { to: a.email, unsubscribeFor: a.email, ...backInStockEmail(a.email, item) });
    if (r !== "failed") {
      await prisma.stockAlert.update({ where: { id: a.id }, data: { notifiedAt: new Date() } });
      if (r === "sent") sent++;
    }
  }
  return { sent };
}

function pause(ms: number) { return new Promise(r => setTimeout(r, ms)); }
