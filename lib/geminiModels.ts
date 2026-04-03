/** Allowed Gemini image models for this app (Nano Banana 3.x only). */
export const GEMINI_31_FLASH_IMAGE_PREVIEW = "gemini-3.1-flash-image-preview";
export const GEMINI_3_PRO_IMAGE_PREVIEW = "gemini-3-pro-image-preview";

/**
 * After primary-model retries fail, switch to the other 3.x image model.
 * Optional `GEMINI_IMAGE_MODEL_FALLBACK` overrides the automatic pair.
 */
export function resolveFallbackImageModel(
  primaryModel: string,
  explicitFallback?: string | null,
): string | null {
  const primary = primaryModel.trim();
  const explicit = explicitFallback?.trim();
  if (explicit) {
    return explicit === primary ? null : explicit;
  }
  const isPro =
    primary === GEMINI_3_PRO_IMAGE_PREVIEW ||
    primary.includes("gemini-3-pro-image");
  const other = isPro ? GEMINI_31_FLASH_IMAGE_PREVIEW : GEMINI_3_PRO_IMAGE_PREVIEW;
  return other === primary ? null : other;
}
