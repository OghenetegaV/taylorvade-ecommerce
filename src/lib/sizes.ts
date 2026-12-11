// src/lib/sizes.ts
// Size lists shared by the admin product forms and the storefront.
// Sizes are stored as plain text on each variant, so shoes need no schema change.

export const CLOTHING_SIZES = ["XS", "S", "M", "L", "XL", "XXL"];

/** EU shoe sizes (the standard in Nigeria). */
export const SHOE_SIZES = ["37", "38", "39", "40", "41", "42", "43", "44", "45", "46", "47", "48"];

export type SizeType = "clothing" | "shoes";

export function sizesFor(type: SizeType): string[] {
  return type === "shoes" ? SHOE_SIZES : CLOTHING_SIZES;
}

export function isShoeSize(size: string): boolean {
  return /^\d{2}(\.5)?$/.test(size.trim());
}

/** A product counts as shoes when any of its sizes is a shoe size. */
export function detectSizeType(sizes: string[]): SizeType {
  return sizes.some(isShoeSize) ? "shoes" : "clothing";
}

const LETTER_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "XXXL", "3XL", "One Size"];

/** Sort key order: letter sizes (XS→XXL), then shoe sizes by number, then anything else. */
export function compareSizes(a: string, b: string): number {
  const rank = (s: string): [number, number] => {
    const li = LETTER_ORDER.indexOf(s);
    if (li !== -1) return [0, li];
    const n = parseFloat(s);
    if (!Number.isNaN(n)) return [1, n];
    return [2, 0];
  };
  const [ga, va] = rank(a);
  const [gb, vb] = rank(b);
  return ga !== gb ? ga - gb : va - vb || a.localeCompare(b);
}
