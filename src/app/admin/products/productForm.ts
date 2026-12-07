// src/app/admin/products/productForm.ts
// Helpers shared by the New Product wizard and the Edit Product page.

import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { VIDEO_TYPES, MAX_VIDEO_MB } from "@/lib/media";

/** File types the media pickers accept. */
export const MEDIA_ACCEPT = "image/*,video/mp4,video/webm,video/quicktime";

export const SIZES = ["XS", "S", "M", "L", "XL", "XXL"];

export const uid = () => Math.random().toString(36).slice(2, 9);

export function makeSku(productName: string, colorLabel: string, size: string) {
  const p = productName.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || "PROD";
  const c = colorLabel.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3)  || "COL";
  const sz = String(size).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") || "SZ";
  // Short unique suffix so two products with the same name/colour/size can never
  // produce the same SKU (which caused "Unique constraint failed on sku").
  const suffix = uid().toUpperCase().slice(0, 4);
  return `TV-${p}-${c}-${sz}-${suffix}`;
}

/** Keeps exactly one primary item, always a photo: the marked photo if there
 *  is one, otherwise the first photo. Videos can't be primary. */
export function withPhotoPrimary<T extends { isPrimary: boolean; video: boolean }>(list: T[]): T[] {
  if (list.some(i => i.isPrimary && !i.video)) {
    return list.map(i => (i.isPrimary && i.video ? { ...i, isPrimary: false } : i));
  }
  const first = list.findIndex(i => !i.video);
  return list.map((i, idx) => ({ ...i, isPrimary: idx === first }));
}

/** Uploads a product photo or video; returns its public URL or throws. */
export async function uploadProductMedia(file: File): Promise<string> {
  return file.type.startsWith("video/") ? uploadProductVideo(file) : uploadProductImage(file);
}

/** Videos go straight from the browser to Supabase via a signed upload URL. */
async function uploadProductVideo(file: File): Promise<string> {
  if (!VIDEO_TYPES.includes(file.type)) throw new Error("Videos must be MP4, WebM or MOV.");
  if (file.size > MAX_VIDEO_MB * 1024 * 1024) throw new Error(`Videos must be under ${MAX_VIDEO_MB}MB.`);

  const r = await fetch("/api/upload/video", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contentType: file.type, size: file.size }),
  });
  const d = await r.json();
  if (!d.success) throw new Error(d.error ?? "Upload failed");

  const { error } = await createSupabaseBrowserClient()
    .storage.from(d.data.bucket)
    .uploadToSignedUrl(d.data.path, d.data.token, file, { contentType: file.type });
  if (error) throw new Error("Video upload failed — please try again.");
  return d.data.publicUrl;
}

/** Uploads one image to /api/upload; returns its public URL or throws. */
async function uploadProductImage(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  form.append("folder", "products");
  const r = await fetch("/api/upload", { method: "POST", body: form });
  const d = await r.json();
  if (!d.success) throw new Error(d.error ?? "Upload failed");
  return d.data.url;
}
