"use client";

import { useEffect, useRef, useState } from "react";

import { extractGifFrames } from "@/lib/gifFrames";
import { downscaleForApi, scaleBase64ToDimensions } from "@/lib/imageResize";
import { mapPool } from "@/lib/mapPool";
import { binarizeOutlinePngBase64 } from "@/lib/outlinePostprocess";

/** Must be ≥ server OUTLINE_API_TIMEOUT_MS (see env.example). */
function getClientTimeoutMs(): number {
  const raw = process.env.NEXT_PUBLIC_OUTLINE_TIMEOUT_MS;
  const n = raw ? Number.parseInt(raw, 10) : 365_000;
  return Number.isFinite(n) && n >= 120_000 ? n : 365_000;
}

function getFrameConcurrency(): number {
  const raw = process.env.NEXT_PUBLIC_FRAME_CONCURRENCY;
  const n = raw ? Number.parseInt(raw, 10) : 3;
  if (!Number.isFinite(n) || n < 1) return 3;
  return Math.min(8, n);
}

/** OpenAI gpt-image input limits are strict; default 1 to avoid bursting past RPM. */
function getOpenAIFrameConcurrency(): number {
  const raw = process.env.NEXT_PUBLIC_OPENAI_FRAME_CONCURRENCY;
  const n = raw ? Number.parseInt(raw, 10) : 1;
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(5, n);
}

function stripDataUrl(data: string): string {
  const i = data.indexOf("base64,");
  return i >= 0 ? data.slice(i + 7) : data;
}

type OutlineProvider = "gemini" | "openai";

async function outlineFrameOnce(
  imageBase64: string,
  mimeType: string,
  timeoutMs: number,
  provider: OutlineProvider,
): Promise<{ base64: string; mimeType: string; model?: string }> {
  const res = await fetch("/api/outline-frame", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      imageBase64: stripDataUrl(imageBase64),
      mimeType,
      provider,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const raw = await res.text();
  let json: {
    imageBase64?: string;
    mimeType?: string;
    model?: string;
    error?: string;
  };
  try {
    json = raw ? (JSON.parse(raw) as typeof json) : {};
  } catch {
    throw new Error(
      `Server returned non-JSON (HTTP ${res.status}): ${raw.slice(0, 400)}`,
    );
  }

  if (!res.ok) {
    const detail = json.error ?? raw.slice(0, 400) ?? `HTTP ${res.status}`;
    if (process.env.NODE_ENV === "development") {
      console.error("[outline-frame]", res.status, detail);
    }
    const err = new Error(detail);
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }
  if (!json.imageBase64) {
    throw new Error(json.error ?? "No image in API response");
  }
  return {
    base64: json.imageBase64,
    mimeType: json.mimeType ?? "image/png",
    model: json.model,
  };
}

async function outlineFrameWithRetry(
  imageBase64: string,
  mimeType: string,
  timeoutMs: number,
  provider: OutlineProvider,
): Promise<{ base64: string; mimeType: string; model?: string }> {
  try {
    return await outlineFrameOnce(imageBase64, mimeType, timeoutMs, provider);
  } catch (e) {
    const status = (e as Error & { status?: number }).status;
    const msg = e instanceof Error ? e.message : String(e);
    const is504 =
      status === 504 ||
      msg.includes("504") ||
      msg.includes("timed out") ||
      msg.includes("Timeout");
    if (is504) {
      await new Promise((r) => setTimeout(r, 2500));
      return outlineFrameOnce(imageBase64, mimeType, timeoutMs, provider);
    }
    throw e;
  }
}

function loadImageFromBase64Png(base64: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load result image"));
    img.src = `data:image/png;base64,${base64}`;
  });
}

async function buildAnimatedGif(
  frameBase64: string[],
  delaysMs: number[],
  width: number,
  height: number,
): Promise<Blob> {
  const { default: GIF } = await import("gif.js/dist/gif.js");
  const gif = new GIF({
    workers: 2,
    workerScript: "/gif.worker.js",
    width,
    height,
    quality: 12,
    repeat: 0,
    background: "#ffffff",
  });

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return Promise.reject(new Error("No canvas context"));
  }

  for (let i = 0; i < frameBase64.length; i++) {
    const img = await loadImageFromBase64Png(frameBase64[i]);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    gif.addFrame(ctx, { delay: delaysMs[i] ?? 100, copy: true });
  }

  return new Promise<Blob>((resolve, reject) => {
    gif.on("finished", (blob: Blob) => resolve(blob));
    gif.on("error", (err: Error) => reject(err));
    gif.render();
  });
}

export function GifOutlineConverter() {
  const [status, setStatus] = useState<string>("");
  const [progress, setProgress] = useState(0);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [inputDims, setInputDims] = useState<{ w: number; h: number } | null>(
    null,
  );
  const [provider, setProvider] = useState<OutlineProvider>("gemini");
  const [modelMeta, setModelMeta] = useState<{
    geminiModel: string;
    openaiModel: string;
  } | null>(null);
  const [lastModelUsed, setLastModelUsed] = useState<string | null>(null);
  const waitTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    void fetch("/api/outline-frame")
      .then((r) => r.json())
      .then((j: { geminiModel?: string; openaiModel?: string }) => {
        if (j.geminiModel && j.openaiModel) {
          setModelMeta({ geminiModel: j.geminiModel, openaiModel: j.openaiModel });
        }
      })
      .catch(() => {
        /* ignore */
      });
  }, []);

  useEffect(() => {
    setLastModelUsed(null);
  }, [provider]);

  const clearWaitTimer = () => {
    if (waitTimerRef.current) {
      clearInterval(waitTimerRef.current);
      waitTimerRef.current = null;
    }
  };

  const onFile = async (file: File | null) => {
    if (!file) return;
    if (!file.type.includes("gif")) {
      setStatus("Please choose a GIF file.");
      return;
    }

    setOutputUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setProgress(0);
    setTotal(0);
    setLastModelUsed(null);
    setBusy(true);
    setStatus("Reading GIF…");

    const clientTimeoutMs = getClientTimeoutMs();
    const concurrency =
      provider === "openai"
        ? getOpenAIFrameConcurrency()
        : getFrameConcurrency();

    try {
      const buf = await file.arrayBuffer();
      const { width, height, frames } = extractGifFrames(buf);
      setInputDims({ w: width, h: height });
      setTotal(frames.length);
      setStatus(
        `Processing ${frames.length} frames (up to ${concurrency} at a time)${
          provider === "openai"
            ? " — OpenAI uses low concurrency by default due to image rate limits"
            : ""
        }…`,
      );

      const started = Date.now();
      clearWaitTimer();
      waitTimerRef.current = setInterval(() => {
        const sec = Math.floor((Date.now() - started) / 1000);
        setStatus((prev) =>
          prev.includes("Building output")
            ? prev
            : `Running… ${sec}s elapsed (parallel ×${concurrency})`,
        );
      }, 1000);

      const outlined = await mapPool(
        frames,
        concurrency,
        async (frame) => {
          const { dataUrl: apiInput, mimeType: apiMime } =
            await downscaleForApi(frame.dataUrl);
          const { base64, mimeType: outMime, model } =
            await outlineFrameWithRetry(
              apiInput,
              apiMime,
              clientTimeoutMs,
              provider,
            );
          if (model) {
            setLastModelUsed(model);
          }
          const scaled = await scaleBase64ToDimensions(
            base64,
            outMime,
            width,
            height,
          );
          return binarizeOutlinePngBase64(scaled, width, height);
        },
        (completed, tot) => {
          setProgress(completed);
          setStatus(
            `API: ${completed} / ${tot} frames finished (${concurrency} concurrent)…`,
          );
        },
      );

      clearWaitTimer();
      setStatus("Building output GIF…");
      const delaysMs = frames.map((f) => f.delayMs);
      const blob = await buildAnimatedGif(outlined, delaysMs, width, height);

      const outUrl = URL.createObjectURL(blob);
      setOutputUrl(outUrl);
      setStatus("Done.");
    } catch (e) {
      clearWaitTimer();
      let msg = e instanceof Error ? e.message : String(e);
      if (e instanceof DOMException && e.name === "AbortError") {
        msg = `Request timed out after ${clientTimeoutMs / 1000}s per frame. Increase NEXT_PUBLIC_OUTLINE_TIMEOUT_MS and OUTLINE_API_TIMEOUT_MS in .env.`;
      }
      setStatus(`Error: ${msg}`);
    } finally {
      setBusy(false);
      clearWaitTimer();
    }
  };

  const pct = total > 0 ? Math.round((progress / total) * 100) : 0;

  const displayedModel =
    lastModelUsed ??
    (provider === "gemini"
      ? modelMeta?.geminiModel
      : modelMeta?.openaiModel) ??
    null;
  const backendLabel =
    provider === "gemini"
      ? "Nano Banana (Gemini)"
      : "OpenAI GPT Image";

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
        <fieldset className="mb-5 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-1 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Image backend
          </legend>
          <div className="flex flex-wrap gap-4">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
              <input
                type="radio"
                name="outline-provider"
                checked={provider === "gemini"}
                disabled={busy}
                onChange={() => setProvider("gemini")}
                className="accent-emerald-600"
              />
              Nano Banana (Gemini)
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
              <input
                type="radio"
                name="outline-provider"
                checked={provider === "openai"}
                disabled={busy}
                onChange={() => setProvider("openai")}
                className="accent-emerald-600"
              />
              OpenAI GPT Image
            </label>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {backendLabel}
            {displayedModel ? (
              <>
                {" "}
                — model{" "}
                <code className="rounded bg-zinc-100 px-1 py-0.5 text-[0.8rem] dark:bg-zinc-800">
                  {displayedModel}
                </code>
              </>
            ) : modelMeta === null ? (
              " — loading model names…"
            ) : (
              " — model name unavailable"
            )}
          </p>
        </fieldset>

        <label className="flex cursor-pointer flex-col gap-2">
          <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Exercise GIF
          </span>
          <input
            type="file"
            accept="image/gif"
            disabled={busy}
            className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-900 file:px-4 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-zinc-800 dark:file:bg-zinc-100 dark:file:text-zinc-900"
            onChange={(e) => void onFile(e.target.files?.[0] ?? null)}
          />
        </label>

        {inputDims && (
          <p className="mt-3 text-xs text-zinc-500">
            Input size: {inputDims.w}×{inputDims.h}px — frames are sent as
            JPEGs for speed, scaled up, then flattened to pure black on pure
            white so the background does not flicker.
          </p>
        )}

        {total > 0 && (
          <div className="mt-4">
            <div className="mb-1 flex justify-between text-xs text-zinc-600 dark:text-zinc-400">
              <span>
                Frames finished: {progress} / {total}
              </span>
              <span>{pct}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
              <div
                className="h-full rounded-full bg-emerald-600 transition-[width] duration-300 dark:bg-emerald-500"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}

        {status && (
          <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400">
            {status}
          </p>
        )}
      </div>

      {outputUrl && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="mb-3 text-sm font-semibold text-zinc-800 dark:text-zinc-200">
            Outline GIF (preview)
          </h2>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={outputUrl}
            alt="Outline animation preview"
            className="mx-auto max-h-[480px] w-auto max-w-full rounded-lg border border-zinc-200 dark:border-zinc-700"
          />
          <a
            href={outputUrl}
            download="exercise-outline.gif"
            className="mt-4 inline-flex items-center justify-center rounded-full bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
          >
            Download GIF
          </a>
        </div>
      )}
    </div>
  );
}
