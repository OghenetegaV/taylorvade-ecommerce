// src/app/api/cron/emails/route.ts
// GET /api/cron/emails — runs the scheduled emails (launch announcement,
// unfinished-checkout and saved-bag reminders, review requests, back-in-stock).
// Called daily by Vercel Cron (vercel.json); site traffic also triggers the
// same jobs every ~15 minutes. Safe to call repeatedly — nothing sends twice.

import { NextRequest, NextResponse } from "next/server";
import { runEmailJobs } from "@/lib/emails/jobs";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  const isVercelCron = (req.headers.get("user-agent") ?? "").startsWith("vercel-cron/");
  if (secret ? auth !== `Bearer ${secret}` : !isVercelCron) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  const result = await runEmailJobs();
  return NextResponse.json({ success: true, data: result });
}
