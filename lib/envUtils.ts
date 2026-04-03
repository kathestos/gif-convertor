/** Strip BOM, quotes, and whitespace from env secrets (common .env mistakes). */
export function sanitizeApiKey(raw: string | undefined): string | null {
  if (raw == null) return null;
  let s = raw.trim().replace(/^\uFEFF/, "");
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    s = s.slice(1, -1).trim();
  }
  return s.length > 0 ? s : null;
}
