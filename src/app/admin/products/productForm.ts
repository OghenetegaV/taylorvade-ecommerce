// src/app/admin/products/productForm.ts
// Helpers shared by the New Product wizard and the Edit Product page.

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

/** Uploads one image to /api/upload; returns its public URL or throws. */
export async function uploadProductImage(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  form.append("folder", "products");
  const r = await fetch("/api/upload", { method: "POST", body: form });
  const d = await r.json();
  if (!d.success) throw new Error(d.error ?? "Upload failed");
  return d.data.url;
}
