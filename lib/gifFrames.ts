import { decompressFrames, parseGIF } from "gifuct-js";

export type ExtractedGifFrame = {
  delayMs: number;
  dataUrl: string;
};

export function extractGifFrames(arrayBuffer: ArrayBuffer): {
  width: number;
  height: number;
  frames: ExtractedGifFrame[];
} {
  const gif = parseGIF(arrayBuffer);
  const frames = decompressFrames(gif, true);
  const w = gif.lsd.width;
  const h = gif.lsd.height;

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not get 2D context");
  }

  const tempCanvas = document.createElement("canvas");
  const tempCtx = tempCanvas.getContext("2d");
  if (!tempCtx) {
    throw new Error("Could not get temp 2D context");
  }

  let backup: ImageData | null = null;
  const out: ExtractedGifFrame[] = [];

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (i > 0) {
      const prev = frames[i - 1];
      const prevDisposal = prev.disposalType ?? 1;
      if (prevDisposal === 2) {
        ctx.clearRect(
          prev.dims.left,
          prev.dims.top,
          prev.dims.width,
          prev.dims.height,
        );
      } else if (prevDisposal === 3 && backup) {
        ctx.putImageData(backup, 0, 0);
        backup = null;
      }
    }

    if ((frame.disposalType ?? 1) === 3) {
      backup = ctx.getImageData(0, 0, w, h);
    }

    const dims = frame.dims;
    tempCanvas.width = dims.width;
    tempCanvas.height = dims.height;
    const patch = tempCtx.createImageData(dims.width, dims.height);
    patch.data.set(frame.patch);
    tempCtx.putImageData(patch, 0, 0);
    ctx.drawImage(tempCanvas, dims.left, dims.top);

    const delayMs = frame.delay ?? 100;
    out.push({
      delayMs,
      dataUrl: canvas.toDataURL("image/png"),
    });
  }

  return { width: w, height: h, frames: out };
}
