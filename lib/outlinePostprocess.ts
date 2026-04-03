/**
 * After the model returns, force every pixel to pure black or pure white so
 * backgrounds cannot flicker (gray / off-white / scene leaks) between frames.
 */
export function binarizeOutlinePngBase64(
  pngBase64: string,
  width: number,
  height: number,
  luminanceThreshold = 138,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = width;
      c.height = height;
      const ctx = c.getContext("2d");
      if (!ctx) {
        reject(new Error("No canvas context"));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const data = ctx.getImageData(0, 0, width, height);
      const d = data.data;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i];
        const g = d[i + 1];
        const b = d[i + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (lum >= luminanceThreshold) {
          d[i] = 255;
          d[i + 1] = 255;
          d[i + 2] = 255;
        } else {
          d[i] = 0;
          d[i + 1] = 0;
          d[i + 2] = 0;
        }
        d[i + 3] = 255;
      }
      ctx.putImageData(data, 0, 0);
      const out = c.toDataURL("image/png");
      const j = out.indexOf("base64,");
      resolve(j >= 0 ? out.slice(j + 7) : out);
    };
    img.onerror = () =>
      reject(new Error("Failed to load frame for outline cleanup"));
    img.src = `data:image/png;base64,${pngBase64}`;
  });
}
