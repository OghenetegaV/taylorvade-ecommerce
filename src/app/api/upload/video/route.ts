// src/app/api/upload/video/route.ts
// POST /api/upload/video — returns a one-time signed upload URL so the admin's
// browser can send a product video straight to Supabase Storage. (Videos are
// too big to pass through a Vercel function, which caps request bodies ~4.5 MB.)

import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/admin";
import { VIDEO_TYPES, MAX_VIDEO_MB } from "@/lib/media";

const BUCKET = "product-images";
const EXT: Record<string, string> = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };

export async function POST(req: NextRequest) {
  const guard = await requireAdmin();
  if (guard instanceof NextResponse) return guard;

  const { contentType, size } = await req.json().catch(() => ({}));
  if (!VIDEO_TYPES.includes(contentType)) {
    return NextResponse.json({ success: false, error: "Videos must be MP4, WebM or MOV." }, { status: 400 });
  }
  if (typeof size !== "number" || size <= 0 || size > MAX_VIDEO_MB * 1024 * 1024) {
    return NextResponse.json({ success: false, error: `Videos must be under ${MAX_VIDEO_MB}MB.` }, { status: 400 });
  }

  const path = `products/videos/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${EXT[contentType]}`;
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) {
    console.error("[Upload video] Supabase error:", error?.message);
    return NextResponse.json({ success: false, error: "Could not start the upload." }, { status: 500 });
  }
  const { data: { publicUrl } } = supabase.storage.from(BUCKET).getPublicUrl(path);

  return NextResponse.json({ success: true, data: { bucket: BUCKET, path, token: data.token, publicUrl } });
}
