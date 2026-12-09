// src/app/api/email/unsubscribe/route.ts
// Unsubscribe link in marketing emails: /api/email/unsubscribe?e=<email>&t=<sig>
// GET shows a confirm button (so link scanners can't unsubscribe people by
// pre-fetching); POST records it. Gmail/Yahoo one-click unsubscribe POSTs here
// directly via the List-Unsubscribe-Post header.
// Order and account emails still go out — only marketing stops.

import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { C, esc, siteUrl, validUnsubscribeToken } from "@/lib/emails/core";

function page(title: string, message: string, form?: { e: string; t: string }) {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)} — Taylor Vade</title></head>
<body style="margin:0;background:${C.cream};font-family:Georgia,serif;color:${C.ink};">
<div style="max-width:440px;margin:12vh auto;padding:44px 36px;background:#fff;border-top:3px solid ${C.ink};text-align:center;">
  <img src="/logo.png" alt="TAYLOR VADE" width="140" style="width:140px;height:auto;margin-bottom:28px;">
  <h1 style="font-weight:normal;font-style:italic;font-size:26px;margin:0 0 14px;">${esc(title)}</h1>
  <p style="font-size:15px;line-height:1.7;color:${C.body};margin:0 0 26px;">${message}</p>
  ${form ? `<form method="post" action="/api/email/unsubscribe?e=${encodeURIComponent(form.e)}&t=${encodeURIComponent(form.t)}">
    <button type="submit" style="background:${C.ink};color:#fff;border:0;padding:15px 34px;font-family:Georgia,serif;font-size:12px;letter-spacing:3px;text-transform:uppercase;cursor:pointer;">Unsubscribe</button>
  </form>` : `<a href="${esc(siteUrl("/"))}" style="color:${C.muted};font-size:13px;">Back to Taylor Vade</a>`}
</div></body></html>`;
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

function params(req: NextRequest) {
  const e = (req.nextUrl.searchParams.get("e") ?? "").trim().toLowerCase();
  const t = req.nextUrl.searchParams.get("t") ?? "";
  return { e, t, ok: !!e && validUnsubscribeToken(e, t) };
}

export async function GET(req: NextRequest) {
  const { e, t, ok } = params(req);
  if (!ok) return page("Link not valid", "This unsubscribe link is incomplete or has expired. Reply to any of our emails and we&rsquo;ll remove you by hand.");
  return page("Unsubscribe?", `Stop marketing emails to <strong>${esc(e)}</strong>? You&rsquo;ll still get emails about your orders.`, { e, t });
}

export async function POST(req: NextRequest) {
  const { e, ok } = params(req);
  if (!ok) return page("Link not valid", "This unsubscribe link is incomplete or has expired.");
  await prisma.emailLog.upsert({
    where: { kind_key: { kind: "unsubscribe", key: e } },
    create: { kind: "unsubscribe", key: e, recipient: e },
    update: {},
  });
  return page("You're unsubscribed", `We won&rsquo;t send marketing emails to <strong>${esc(e)}</strong> any more. You&rsquo;ll still receive emails about your orders. Changed your mind? Sign up again any time from our website.`);
}
