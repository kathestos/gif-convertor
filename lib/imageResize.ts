/** Browser-only helpers: shrink frames for faster API calls, then scale results back. */

/** Longer edge cap — lower = smaller payloads & usually faster model time. */
const DEFAULT_API_MAX_DIMENSION = 768;

export function downscaleForApi(
  dataUrl: string,
  maxDim: number = DEFAULT_API_MAX_DIMENSION,
): Promise<{ dataUrl: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let w = img.width;
      let h = img.height;
      const longest = Math.max(w, h);
      const scale = longest > maxDim ? maxDim / longest : 1;
      w = Math.round(w * scale);
      h = Math.round(h * scale);
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      if (!ctx) {
        reject(new Error("No canvas context"));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve({
        dataUrl: c.toDataURL("image/jpeg", 0.85),
        mimeType: "image/jpeg",
      });
    };
    img.onerror = () => reject(new Error("Failed to load frame for resize"));
    img.src = dataUrl;
  });
}

export function scaleBase64ToDimensions(
  base64: string,
  mimeType: string,
  targetW: number,
  targetH: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = targetW;
      c.height = targetH;
      const ctx = c.getContext("2d");
      if (!ctx) {
        reject(new Error("No canvas context"));
        return;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const out = c.toDataURL("image/png");
      const i = out.indexOf("base64,");
      resolve(i >= 0 ? out.slice(i + 7) : out);
    };
    img.onerror = () => reject(new Error("Failed to load API result image"));
    img.src = `data:${mimeType};base64,${base64}`;
  });
}
