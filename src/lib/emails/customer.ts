// src/lib/emails/customer.ts
// Emails to shoppers. Each `xxxEmail()` builds { subject, html } (pure, used by
// the senders and by previews); each `sendXxx()` loads what it needs and sends.

import prisma from "@/lib/prisma";
import { isPreLaunch, launchLabel } from "@/lib/launch";
import { SUBSCRIBER_DISCOUNT_PERCENT } from "@/lib/subscriberOffer";
import {
  C, siteUrl, esc, money, orderRef, firstName, button, eyebrow, heading, para, divider,
  codeBox, details, itemRows, totals, layout, sendMail, sendOnce, isUnsubscribed,
  type LineItem,
} from "./core";

export type Built = { subject: string; html: string };

// ── Shared order loading ─────────────────────────────────────────────────────
export async function loadOrder(orderId: string) {
  return prisma.order.findUnique({
    where: { id: orderId },
    include: {
      profile: true,
      address: true,
      items: {
        include: {
          product: {
            select: {
              name: true, slug: true,
              images: { where: { isPrimary: true }, take: 1, select: { url: true } },
            },
          },
          variant: { select: { colorLabel: true, size: true, sku: true } },
        },
      },
    },
  });
}
export type FullOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

export function orderLineItems(order: FullOrder): LineItem[] {
  return order.items.map(i => ({
    name: i.product.name,
    detail: `${i.variant.colorLabel} · Size ${i.variant.size}`,
    quantity: i.quantity,
    price: money(i.total, order.currency),
    image: i.product.images[0]?.url ?? null,
    href: siteUrl(`/products/${i.product.slug}`),
  }));
}

export function orderTotals(order: FullOrder): [string, string, boolean?][] {
  const subtotal = order.items.reduce((s, i) => s + Number(i.total), 0);
  const discount = Number(order.discountAmount ?? 0);
  const total    = Number(order.totalAmount);
  const shipping = Math.max(0, Math.round((total - (subtotal - discount)) * 100) / 100);
  const rows: [string, string, boolean?][] = [["Subtotal", money(subtotal, order.currency)]];
  if (discount > 0) rows.push([`Discount${order.discountCode ? ` (${order.discountCode})` : ""}`, `−${money(discount, order.currency)}`]);
  rows.push(["Delivery", shipping > 0 ? money(shipping, order.currency) : "Free"]);
  rows.push(["Total", money(total, order.currency), true]);
  return rows;
}

function addressBlock(order: FullOrder): string {
  const a = order.address;
  return [a.fullName, a.addressLine1, a.addressLine2, `${a.city}, ${a.state}`, a.country, a.phone]
    .filter(Boolean).map(esc).join("<br>");
}

function greeting(name: string | null | undefined): string {
  const n = firstName(name);
  return n ? `Dear ${esc(n)},` : "Hello,";
}

// ── 1. Subscriber welcome (waitlist / newsletter) ────────────────────────────
export function subscriberWelcomeEmail(email: string, code: string): Built {
  const pre = isPreLaunch();
  return {
    subject: `Your ${SUBSCRIBER_DISCOUNT_PERCENT}% off code — Taylor Vade`,
    html: layout({
      preheader: pre
        ? `You're on the early access list. Your personal ${SUBSCRIBER_DISCOUNT_PERCENT}% code is inside.`
        : `Welcome to Taylor Vade. Your personal ${SUBSCRIBER_DISCOUNT_PERCENT}% code is inside.`,
      unsubscribeFor: email,
      reason: "You're receiving this because you signed up at taylorvade.com.",
      body: `
        <div style="text-align:center;">
          ${eyebrow(pre ? "You're on the list" : "Welcome to Taylor Vade")}
          ${heading(`${SUBSCRIBER_DISCOUNT_PERCENT}% off is yours.`)}
          ${para(pre
            ? `Thank you for joining our early access list. Here is your personal code for ${SUBSCRIBER_DISCOUNT_PERCENT}% off your first order &mdash; it&rsquo;s ready for you the moment we open on <strong style="color:${C.ink};">${esc(launchLabel())}</strong>. We&rsquo;ll email you as soon as the doors open.`
            : `Thank you for signing up. Here is your personal code for ${SUBSCRIBER_DISCOUNT_PERCENT}% off your first order.`,
            { center: true })}
          ${codeBox(code, `Enter it at checkout with this email address (${esc(email)}). One use only.`)}
          ${pre ? "" : button(siteUrl("/"), "Shop now")}
        </div>`,
    }),
  };
}

export async function sendSubscriberCouponEmail(to: string, code: string, _percent?: number) {
  const { subject, html } = subscriberWelcomeEmail(to, code);
  await sendMail({ to, subject, html, unsubscribeFor: to });
}

// ── 2. Launch announcement ───────────────────────────────────────────────────
export function launchEmail(email: string, code: string | null): Built {
  return {
    subject: "We're open — Taylor Vade is live",
    html: layout({
      preheader: code
        ? `The wait is over. Your ${SUBSCRIBER_DISCOUNT_PERCENT}% off code is ready to use today.`
        : "The wait is over. The Taylor Vade collection is now open.",
      unsubscribeFor: email,
      reason: "You're receiving this because you joined the Taylor Vade early access list.",
      body: `
        <div style="text-align:center;">
          ${eyebrow("A new chapter begins")}
          ${heading("The wait is over.")}
          ${para("Taylor Vade is officially open. The new collection is live, and as one of the first on our list, you get first pick &mdash; before pieces start selling out.", { center: true })}
          ${code ? `
            ${para(`Your personal <strong style="color:${C.ink};">${SUBSCRIBER_DISCOUNT_PERCENT}% off</strong> is ready to use now:`, { center: true })}
            ${codeBox(code, `Enter it at checkout with ${esc(email)}. One use only.`)}` : ""}
          ${button(siteUrl("/"), "Shop the collection")}
          ${divider()}
          ${para("Thank you for waiting with us. This is just the beginning.", { center: true, small: true })}
        </div>`,
    }),
  };
}

// ── 3. Account welcome ───────────────────────────────────────────────────────
export function accountWelcomeEmail(name: string | null): Built {
  return {
    subject: "Welcome to Taylor Vade",
    html: layout({
      preheader: "Your account is ready — track orders, save favourites and check out faster.",
      reason: "You're receiving this because you created an account at taylorvade.com.",
      body: `
        ${eyebrow("Welcome")}
        ${heading("Your account is ready.")}
        ${para(greeting(name))}
        ${para("Thank you for creating a Taylor Vade account. From here you can:")}
        ${para(`&mdash;&nbsp; Track your orders and delivery<br>&mdash;&nbsp; Save pieces to your wishlist<br>&mdash;&nbsp; Check out faster with saved addresses`)}
        ${button(siteUrl("/account"), "Go to my account")}
        ${divider()}
        ${para(`New here? Join our list from the footer of any page for <strong style="color:${C.ink};">${SUBSCRIBER_DISCOUNT_PERCENT}% off your first order</strong>.`, { small: true })}`,
    }),
  };
}

export async function sendAccountWelcomeEmail(to: string, name: string | null) {
  await sendOnce("account-welcome", to.toLowerCase(), { to, ...accountWelcomeEmail(name) });
}

// ── 4. Order confirmation ────────────────────────────────────────────────────
export function orderConfirmationEmail(order: FullOrder): Built {
  const ref = orderRef(order.id);
  return {
    subject: `Order confirmed — #${ref}`,
    html: layout({
      preheader: `Thank you for your order. We're preparing #${ref} now.`,
      body: `
        ${eyebrow(`Order #${ref}`)}
        ${heading("Thank you for your order.")}
        ${para(`${greeting(order.profile.fullName)} we&rsquo;ve received your payment and our team is preparing your pieces. We&rsquo;ll email you again as soon as your order is on its way.`)}
        ${itemRows(orderLineItems(order))}
        ${totals(orderTotals(order))}
        ${divider()}
        ${details([
          ["Order", `#${ref}`],
          ["Deliver to", addressBlock(order)],
          ["Email", esc(order.profile.email)],
        ])}
        <div style="height:18px;"></div>
        ${button(siteUrl("/account/orders"), "View my order")}
        ${para("Questions about your order? Just reply to this email.", { center: true, small: true })}`,
    }),
  };
}

export async function sendOrderConfirmationEmail(orderId: string) {
  const order = await loadOrder(orderId);
  if (!order) throw new Error(`Order ${orderId} not found`);
  await sendOnce("order-confirmation", order.id, { to: order.profile.email, ...orderConfirmationEmail(order) });
}

// ── 5. Order status: shipped / delivered / cancelled ─────────────────────────
export function orderShippedEmail(order: FullOrder): Built {
  const ref = orderRef(order.id);
  return {
    subject: `Your order is on its way — #${ref}`,
    html: layout({
      preheader: `Good news — order #${ref} has left our studio.`,
      body: `
        ${eyebrow(`Order #${ref}`)}
        ${heading("Your order is on its way.")}
        ${para(`${greeting(order.profile.fullName)} your Taylor Vade pieces have left our studio and are on their way to you. Please keep your phone (<strong style="color:${C.ink};">${esc(order.address.phone)}</strong>) close in case the courier needs to reach you.`)}
        ${itemRows(orderLineItems(order))}
        ${divider()}
        ${details([["Delivering to", addressBlock(order)]])}
        <div style="height:18px;"></div>
        ${button(siteUrl("/account/orders"), "Track my order")}`,
    }),
  };
}

export function orderDeliveredEmail(order: FullOrder): Built {
  const ref = orderRef(order.id);
  return {
    subject: `Delivered — order #${ref}`,
    html: layout({
      preheader: "Your Taylor Vade order has been delivered. We hope you love it.",
      body: `
        <div style="text-align:center;">
          ${eyebrow(`Order #${ref}`)}
          ${heading("Your order has arrived.")}
          ${para(`${greeting(order.profile.fullName)} your order has been delivered. We hope it feels as good as it looks.`, { center: true })}
        </div>
        ${itemRows(orderLineItems(order))}
        ${divider()}
        ${para("Something not quite right with the fit or your order? Just reply to this email and our team will help. You can find our returns details on each product page under <em>Delivery &amp; Returns</em>.", { small: true })}
        ${button(siteUrl("/"), "Continue shopping")}`,
    }),
  };
}

export function orderCancelledEmail(order: FullOrder): Built {
  const ref = orderRef(order.id);
  const paid = order.paymentStatus === "SUCCESS";
  return {
    subject: `Order cancelled — #${ref}`,
    html: layout({
      preheader: `Order #${ref} has been cancelled.`,
      body: `
        ${eyebrow(`Order #${ref}`)}
        ${heading("Your order has been cancelled.")}
        ${para(`${greeting(order.profile.fullName)} order #${ref} has been cancelled.`)}
        ${para(paid
          ? `Your payment of <strong style="color:${C.ink};">${esc(money(order.totalAmount, order.currency))}</strong> will be refunded to your original payment method. Refunds usually reach your account within 5&ndash;10 working days, depending on your bank.`
          : "No payment was taken for this order.")}
        ${itemRows(orderLineItems(order))}
        ${divider()}
        ${para("If you didn&rsquo;t expect this or have any questions, just reply to this email and we&rsquo;ll help.", { small: true })}
        ${button(siteUrl("/"), "Visit the shop")}`,
    }),
  };
}

const STATUS_EMAILS = {
  SHIPPED:   { kind: "order-shipped",   build: orderShippedEmail },
  DELIVERED: { kind: "order-delivered", build: orderDeliveredEmail },
  CANCELLED: { kind: "order-cancelled", build: orderCancelledEmail },
} as const;

/** Customer email for a status change, if that status has one. */
export async function sendOrderStatusEmail(orderId: string, status: string) {
  const cfg = STATUS_EMAILS[status as keyof typeof STATUS_EMAILS];
  if (!cfg) return;
  const order = await loadOrder(orderId);
  if (!order) return;
  // An unpaid order being cleared out is housekeeping, not news to the shopper.
  if (status === "CANCELLED" && order.paymentStatus !== "SUCCESS") return;
  await sendOnce(cfg.kind, order.id, { to: order.profile.email, ...cfg.build(order) });
}

// ── 6. Unfinished checkout / saved bag reminders ─────────────────────────────
export function checkoutReminderEmail(order: FullOrder): Built {
  return {
    subject: "You left something behind",
    html: layout({
      preheader: "Your pieces are still waiting — complete your order before they sell out.",
      unsubscribeFor: order.profile.email,
      reason: "You're receiving this because you started a checkout at taylorvade.com.",
      body: `
        ${eyebrow("Still thinking it over?")}
        ${heading("Your pieces are waiting.")}
        ${para(`${greeting(order.profile.fullName)} it looks like your checkout wasn&rsquo;t completed, so no payment was taken. Your pieces aren&rsquo;t reserved &mdash; complete your order before your size sells out.`)}
        ${itemRows(orderLineItems(order))}
        ${totals([["Total", money(order.totalAmount, order.currency), true]])}
        <div style="height:10px;"></div>
        ${button(siteUrl("/checkout"), "Complete my order")}
        ${para("Had trouble paying? Reply to this email and we&rsquo;ll help you finish your order.", { center: true, small: true })}`,
    }),
  };
}

export function cartReminderEmail(email: string, name: string | null, items: LineItem[]): Built {
  return {
    subject: "Still thinking about these?",
    html: layout({
      preheader: "The pieces in your bag are still available — for now.",
      unsubscribeFor: email,
      reason: "You're receiving this because you left items in your bag at taylorvade.com.",
      body: `
        ${eyebrow("Your bag")}
        ${heading("Still thinking about these?")}
        ${para(`${greeting(name)} you left a few pieces in your bag. We&rsquo;ve saved them for you &mdash; but sizes go quickly.`)}
        ${itemRows(items)}
        <div style="height:10px;"></div>
        ${button(siteUrl("/checkout"), "Return to my bag")}`,
    }),
  };
}

// ── 7. Review request + recommendations ──────────────────────────────────────
export function reviewRequestEmail(order: FullOrder, recommendations: LineItem[]): Built {
  const products = [...new Map(order.items.map(i => [i.product.slug, i])).values()];
  return {
    subject: "How are you finding your Taylor Vade pieces?",
    html: layout({
      preheader: "Tell us what you think — it takes a minute and helps others choose.",
      unsubscribeFor: order.profile.email,
      reason: "You're receiving this because you ordered from taylorvade.com.",
      body: `
        ${eyebrow("We'd love your thoughts")}
        ${heading("How are you finding them?")}
        ${para(`${greeting(order.profile.fullName)} you&rsquo;ve had your order for a few days now. We&rsquo;d love to know what you think &mdash; a short review helps others find their fit, and helps us make every piece better.`)}
        ${itemRows(products.map(i => ({
          name: i.product.name,
          detail: `${i.variant.colorLabel} · Size ${i.variant.size}`,
          image: i.product.images[0]?.url ?? null,
          href: siteUrl(`/products/${i.product.slug}#reviews`),
          price: "Review ›",
        })))}
        <div style="height:10px;"></div>
        ${button(siteUrl(`/products/${products[0]?.product.slug ?? ""}#reviews`), "Write a review")}
        ${recommendations.length ? `
          ${divider()}
          ${eyebrow("You might also like")}
          ${itemRows(recommendations)}
          ${button(siteUrl("/"), "Explore the collection")}` : ""}`,
    }),
  };
}

// ── 8. Back in stock ─────────────────────────────────────────────────────────
export function backInStockEmail(email: string, item: LineItem): Built {
  return {
    subject: `Back in stock: ${item.name}`,
    html: layout({
      preheader: `${item.name} is available again — get it before it goes.`,
      unsubscribeFor: email,
      reason: "You're receiving this because you asked to be notified when this piece was back.",
      body: `
        ${eyebrow("Back in stock")}
        ${heading("It's back.")}
        ${para("You asked us to let you know &mdash; the piece you were waiting for is available again. Stock is limited, so we can&rsquo;t hold it for long.")}
        ${itemRows([item])}
        <div style="height:10px;"></div>
        ${button(item.href ?? siteUrl("/"), "Shop it now")}`,
    }),
  };
}

/** Marketing sends skip anyone who unsubscribed. */
export async function canMarketTo(email: string): Promise<boolean> {
  return !(await isUnsubscribed(email));
}
