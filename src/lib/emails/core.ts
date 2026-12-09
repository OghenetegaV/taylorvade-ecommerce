// src/lib/emails/core.ts
// Shared plumbing for every email the site sends: Gmail transport, the
// branded layout, formatting helpers, the once-only send log and signed
// unsubscribe links. Templates live in customer.ts (shoppers) and store.ts
// (alerts to the team).

import crypto from "crypto";
import nodemailer, { type Transporter } from "nodemailer";
import prisma from "@/lib/prisma";

// ── Brand ────────────────────────────────────────────────────────────────────
export const C = {
  ink:    "#1a1008",
  body:   "#5a4a3a",
  muted:  "#8a7a6a",
  line:   "#ece6de",
  cream:  "#f7f5f2",
  tan:    "#a07c52",
  white:  "#ffffff",
};
const FONT = "Georgia, 'Times New Roman', serif";

/** Public site URL for links in emails (never localhost — emails are read elsewhere). */
export function siteUrl(path = ""): string {
  const env = process.env.NEXT_PUBLIC_APP_URL ?? "";
  const base = env && !/localhost|127\.0\.0\.1/.test(env) ? env : "https://www.taylorvade.com";
  return base.replace(/\/$/, "") + path;
}

// ── Formatting ───────────────────────────────────────────────────────────────
/** Customer-supplied text goes into HTML, so escape it. */
export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function money(amount: unknown, currency = "NGN"): string {
  const n = Number(amount ?? 0);
  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${currency} ${n.toLocaleString()}`;
  }
}

export function orderRef(id: string): string {
  return id.slice(-8).toUpperCase();
}

export function firstName(fullName: string | null | undefined): string {
  return (fullName ?? "").trim().split(/\s+/)[0] ?? "";
}

export function lagosDate(d: Date): string {
  return d.toLocaleString("en-GB", {
    timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

// ── Building blocks ──────────────────────────────────────────────────────────
export function button(href: string, label: string): string {
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:8px auto 4px;">
    <tr><td bgcolor="${C.ink}" style="background:${C.ink};">
      <a href="${esc(href)}" style="display:inline-block;padding:15px 38px;font-family:${FONT};font-size:12px;letter-spacing:3px;text-transform:uppercase;color:${C.white};text-decoration:none;">${esc(label)}</a>
    </td></tr>
  </table>`;
}

export function eyebrow(text: string): string {
  return `<p style="margin:0 0 14px;font-family:${FONT};font-size:11px;letter-spacing:4px;text-transform:uppercase;color:${C.tan};">${esc(text)}</p>`;
}

export function heading(text: string): string {
  return `<h1 style="margin:0 0 16px;font-family:${FONT};font-size:28px;line-height:1.2;font-weight:normal;font-style:italic;color:${C.ink};">${esc(text)}</h1>`;
}

export function para(html: string, opts: { center?: boolean; small?: boolean } = {}): string {
  return `<p style="margin:0 0 18px;font-family:${FONT};font-size:${opts.small ? 13 : 15}px;line-height:1.7;color:${opts.small ? C.muted : C.body};${opts.center ? "text-align:center;" : ""}">${html}</p>`;
}

export function divider(): string {
  return `<div style="height:1px;background:${C.line};margin:28px 0;line-height:1px;font-size:1px;">&nbsp;</div>`;
}

export function codeBox(code: string, caption?: string): string {
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:6px auto 14px;">
    <tr><td style="border:1px solid ${C.ink};padding:16px 30px;font-family:'Courier New',monospace;font-size:21px;letter-spacing:4px;color:${C.ink};text-align:center;">${esc(code)}</td></tr>
  </table>
  ${caption ? para(caption, { center: true, small: true }) : ""}`;
}

/** Two-column label/value rows (order details, store alerts). */
export function details(rows: [string, string][]): string {
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px;">
    ${rows.map(([k, v]) => `
    <tr>
      <td valign="top" style="padding:7px 12px 7px 0;width:38%;font-family:${FONT};font-size:11px;letter-spacing:2px;text-transform:uppercase;color:${C.muted};border-bottom:1px solid ${C.line};">${esc(k)}</td>
      <td valign="top" style="padding:7px 0;font-family:${FONT};font-size:14px;line-height:1.5;color:${C.ink};border-bottom:1px solid ${C.line};">${v}</td>
    </tr>`).join("")}
  </table>`;
}

export type LineItem = {
  name: string; detail?: string; quantity?: number; price?: string;
  image?: string | null; href?: string;
};

/** Product rows with thumbnail (orders, cart, back-in-stock). */
export function itemRows(items: LineItem[]): string {
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px;">
    ${items.map(it => {
      const img = it.image
        ? `<img src="${esc(it.image)}" width="64" height="86" alt="" style="display:block;width:64px;height:86px;object-fit:cover;border:0;background:${C.cream};">`
        : `<div style="width:64px;height:86px;background:${C.cream};"></div>`;
      const name = it.href
        ? `<a href="${esc(it.href)}" style="color:${C.ink};text-decoration:none;">${esc(it.name)}</a>`
        : esc(it.name);
      return `
    <tr>
      <td valign="top" style="padding:12px 14px 12px 0;width:64px;border-bottom:1px solid ${C.line};">${it.href ? `<a href="${esc(it.href)}">${img}</a>` : img}</td>
      <td valign="top" style="padding:12px 0;border-bottom:1px solid ${C.line};font-family:${FONT};">
        <div style="font-size:15px;color:${C.ink};">${name}</div>
        ${it.detail ? `<div style="font-size:13px;color:${C.muted};margin-top:4px;">${esc(it.detail)}</div>` : ""}
        ${it.quantity ? `<div style="font-size:13px;color:${C.muted};margin-top:2px;">Qty ${it.quantity}</div>` : ""}
      </td>
      <td valign="top" align="right" style="padding:12px 0;border-bottom:1px solid ${C.line};font-family:${FONT};font-size:14px;color:${C.ink};white-space:nowrap;">${it.price ? esc(it.price) : ""}</td>
    </tr>`;
    }).join("")}
  </table>`;
}

/** Right-aligned totals block under itemRows. */
export function totals(rows: [string, string, boolean?][]): string {
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 8px;">
    ${rows.map(([k, v, strong]) => `
    <tr>
      <td align="right" style="padding:5px 16px 5px 0;font-family:${FONT};font-size:${strong ? 15 : 13}px;color:${strong ? C.ink : C.muted};">${esc(k)}</td>
      <td align="right" style="padding:5px 0;width:120px;font-family:${FONT};font-size:${strong ? 16 : 14}px;color:${C.ink};${strong ? "font-weight:bold;" : ""}white-space:nowrap;">${esc(v)}</td>
    </tr>`).join("")}
  </table>`;
}

// ── Layout ───────────────────────────────────────────────────────────────────
export type Layout = {
  preheader: string;
  body: string;
  /** Marketing emails carry an unsubscribe link for this address. */
  unsubscribeFor?: string;
  /** Short line under the footer explaining why they got it. */
  reason?: string;
  /** Internal alerts get a slimmer footer. */
  internal?: boolean;
};

export function layout({ preheader, body, unsubscribeFor, reason, internal }: Layout): string {
  const logo = siteUrl("/logo.png");
  const footer = internal
    ? `Taylor Vade store alert &middot; <a href="${esc(siteUrl("/admin"))}" style="color:${C.muted};">Open dashboard</a>`
    : `
      <a href="${esc(siteUrl("/"))}" style="color:${C.muted};text-decoration:none;">Shop</a> &nbsp;&middot;&nbsp;
      <a href="${esc(siteUrl("/account"))}" style="color:${C.muted};text-decoration:none;">My account</a> &nbsp;&middot;&nbsp;
      <a href="${esc(siteUrl("/privacy"))}" style="color:${C.muted};text-decoration:none;">Privacy</a>
      <br><br>Taylor Vade &middot; Lagos, Nigeria
      ${reason ? `<br>${esc(reason)}` : ""}
      ${unsubscribeFor ? `<br><a href="${esc(unsubscribeUrl(unsubscribeFor))}" style="color:${C.muted};">Unsubscribe</a>` : ""}
      <br>Questions? Just reply to this email.`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<title>Taylor Vade</title>
</head>
<body style="margin:0;padding:0;background:${C.cream};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.cream}" style="background:${C.cream};">
  <tr><td align="center" style="padding:32px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
      <tr><td align="center" style="padding:6px 0 26px;">
        <a href="${esc(siteUrl("/"))}" style="text-decoration:none;">
          <img src="${esc(logo)}" width="150" alt="TAYLOR VADE" style="display:block;width:150px;height:auto;border:0;font-family:${FONT};font-size:20px;letter-spacing:6px;color:${C.ink};">
        </a>
      </td></tr>
      <tr><td bgcolor="${C.white}" style="background:${C.white};padding:44px 40px 40px;border-top:3px solid ${internal ? C.tan : C.ink};" class="card">
        ${body}
      </td></tr>
      <tr><td align="center" style="padding:26px 20px 0;font-family:${FONT};font-size:12px;line-height:1.8;color:${C.muted};">
        ${footer}
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

// ── Sending ──────────────────────────────────────────────────────────────────
let transporter: Transporter | null = null;

export type Mail = {
  to: string | string[];
  subject: string;
  html: string;
  /** Adds List-Unsubscribe headers (Gmail/Yahoo one-click). */
  unsubscribeFor?: string;
  replyTo?: string;
};

/** Sends through the store Gmail. Returns false (and logs) when not configured. */
export async function sendMail({ to, subject, html, unsubscribeFor, replyTo }: Mail): Promise<boolean> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) {
    console.warn("[Email] GMAIL_USER / GMAIL_APP_PASSWORD not set — email not sent:", subject);
    return false;
  }
  transporter ??= nodemailer.createTransport({ service: "gmail", auth: { user, pass } });

  const headers: Record<string, string> = {};
  if (unsubscribeFor) {
    headers["List-Unsubscribe"] = `<${unsubscribeUrl(unsubscribeFor)}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }
  // Testing/staging: EMAIL_REDIRECT_ALL sends everything to one inbox instead.
  const redirect = process.env.EMAIL_REDIRECT_ALL;
  const realTo = Array.isArray(to) ? to.join(", ") : to;
  await transporter.sendMail({
    from: `Taylor Vade <${user}>`,
    to: redirect || to,
    subject: redirect ? `[TEST → ${realTo}] ${subject}` : subject,
    html, replyTo, headers,
    text: htmlToText(html),
  });
  return true;
}

/** The team inbox(es): STORE_NOTIFICATION_EMAIL, comma-separated. */
export function storeRecipients(): string[] {
  return (process.env.STORE_NOTIFICATION_EMAIL ?? "")
    .split(",").map(s => s.trim()).filter(Boolean);
}

function htmlToText(html: string): string {
  return html
    .replace(/<div style="display:none[\s\S]*?<\/div>/, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => {
      const text = label.replace(/<[^>]+>/g, "").trim();
      return text ? `${text} (${href.replace(/&amp;/g, "&")})` : "";
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h1|tr|div|table)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&middot;/g, "·").replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#?\w+;/g, "")
    .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ── Once-only log ────────────────────────────────────────────────────────────
/** Reserves (kind, key). True if this caller got it; false if it was already taken. */
export async function claim(kind: string, key: string, recipient?: string): Promise<boolean> {
  try {
    await prisma.emailLog.create({ data: { kind, key, recipient: recipient ?? null } });
    return true;
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code === "P2002") return false;
    // Table not created yet (db push pending): send anyway rather than drop
    // order emails; only the duplicate protection is lost.
    if (code === "P2021") {
      console.warn("[Email] email_logs table missing — sending without once-only check");
      return true;
    }
    throw e;
  }
}

export async function release(kind: string, key: string): Promise<void> {
  await prisma.emailLog.deleteMany({ where: { kind, key } }).catch(() => {});
}

/** Claim, send, and release the claim if sending fails (so a later run retries). */
export async function sendOnce(kind: string, key: string, mail: Mail): Promise<"sent" | "skipped" | "failed"> {
  const to = Array.isArray(mail.to) ? mail.to.join(",") : mail.to;
  if (!(await claim(kind, key, to))) return "skipped";
  try {
    return (await sendMail(mail)) ? "sent" : (await release(kind, key), "failed");
  } catch (e) {
    console.error(`[Email] ${kind} to ${to} failed:`, e);
    await release(kind, key);
    return "failed";
  }
}

// ── Unsubscribe ──────────────────────────────────────────────────────────────
function signingSecret(): string {
  return process.env.EMAIL_SIGNING_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "taylor-vade-email";
}

export function unsubscribeToken(email: string): string {
  return crypto.createHmac("sha256", signingSecret()).update(email.trim().toLowerCase()).digest("hex").slice(0, 32);
}

export function unsubscribeUrl(email: string): string {
  const e = email.trim().toLowerCase();
  return siteUrl(`/api/email/unsubscribe?e=${encodeURIComponent(e)}&t=${unsubscribeToken(e)}`);
}

export function validUnsubscribeToken(email: string, token: string): boolean {
  const a = Buffer.from(unsubscribeToken(email));
  const b = Buffer.from(String(token));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function isUnsubscribed(email: string): Promise<boolean> {
  const row = await prisma.emailLog.findUnique({
    where: { kind_key: { kind: "unsubscribe", key: email.trim().toLowerCase() } },
  }).catch(() => null);
  return !!row;
}
