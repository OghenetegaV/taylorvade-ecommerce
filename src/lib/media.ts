// src/lib/media.ts
// Product media lives in the product_images table; videos are told apart by
// their file extension. Rule: the primary (thumbnail) item is always a photo,
// so cards, cart, orders etc. never get a video where they expect an image.

export const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
export const MAX_VIDEO_MB = 50;

export function isVideoUrl(url: string | null | undefined): boolean {
  return !!url && /\.(mp4|webm|mov|m4v)(?:[?#]|$)/i.test(url);
}

/** Index of the item to make primary: the marked one if it's a photo, else the
 *  first photo. -1 when there are no photos at all. */
export function pickPrimaryIndex(items: { url: string; isPrimary?: boolean }[]): number {
  const marked = items.findIndex(i => i.isPrimary && !isVideoUrl(i.url));
  return marked >= 0 ? marked : items.findIndex(i => !isVideoUrl(i.url));
}
