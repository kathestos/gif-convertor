import {
  OUTLINE_IMAGE_PROMPT,
  OUTLINE_IMAGE_PROMPT_SHORT,
} from "@/lib/outlinePrompt";

export type OpenAIImageResult = { imageBase64: string; mimeType: string };

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Thrown when the API asks us to back off (429 or rate-limit message). */
class OpenAIRateLimitError extends Error {
  constructor(
    message: string,
    readonly suggestedWaitSec: number | null,
  ) {
    super(message);
    this.name = "OpenAIRateLimitError";
  }
}

function readOpenAIError(json: unknown): string | null {
  if (!json || typeof json !== "object") return null;
  const err = (json as { error?: { message?: string } }).error;
  return err?.message ?? null;
}

function parseSuggestedWaitSec(
  retryAfterHeader: string | null,
  message: string,
): number | null {
  if (retryAfterHeader) {
    const n = Number.parseFloat(retryAfterHeader.trim());
    if (Number.isFinite(n) && n >= 0) return n;
  }
  const m = /try again in (\d+)s/i.exec(message);
  if (m) return Number.parseInt(m[1], 10);
  return null;
}

function isRateLimitStatus(status: number, message: string): boolean {
  return (
    status === 429 ||
    /rate limit/i.test(message) ||
    /too many requests/i.test(message)
  );
}

async function editOnce(
  apiKey: string,
  model: string,
  mimeType: string,
  imageBase64: string,
  prompt: string,
  timeoutMs: number,
): Promise<OpenAIImageResult | null> {
  const buf = Buffer.from(imageBase64, "base64");
  const ext =
    mimeType.toLowerCase().includes("png") ||
    mimeType.toLowerCase().includes("webp")
      ? "png"
      : "jpg";
  const filename = ext === "png" ? "input.png" : "input.jpg";

  const form = new FormData();
  form.append(
    "image",
    new Blob([buf], { type: mimeType || "image/jpeg" }),
    filename,
  );
  form.append("prompt", prompt);
  form.append("model", model);
  form.append("n", "1");
  form.append("size", "auto");
  form.append("output_format", "png");

  const res = await fetch("https://api.openai.com/v1/images/edits", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(timeoutMs),
  });

  const rawText = await res.text();
  let json: unknown;
  try {
    json = rawText.length ? JSON.parse(rawText) : {};
  } catch {
    throw new Error(
      `OpenAI returned non-JSON (HTTP ${res.status}): ${rawText.slice(0, 280)}`,
    );
  }

  const apiErr = readOpenAIError(json);
  const message = apiErr ?? `OpenAI API HTTP ${res.status}`;
  const retryAfterHdr = res.headers.get("retry-after");

  if (!res.ok) {
    if (isRateLimitStatus(res.status, message)) {
      throw new OpenAIRateLimitError(
        message,
        parseSuggestedWaitSec(retryAfterHdr, message),
      );
    }
    throw new Error(message);
  }
  if (apiErr) {
    if (isRateLimitStatus(0, apiErr)) {
      throw new OpenAIRateLimitError(
        apiErr,
        parseSuggestedWaitSec(retryAfterHdr, apiErr),
      );
    }
    throw new Error(apiErr);
  }

  const data = (json as { data?: Array<{ b64_json?: string }> }).data;
  const b64 = data?.[0]?.b64_json;
  if (!b64) return null;
  return { imageBase64: b64, mimeType: "image/png" };
}

async function editOnceRespectingRateLimit(
  apiKey: string,
  model: string,
  mimeType: string,
  imageBase64: string,
  prompt: string,
  timeoutMs: number,
  options?: { maxRateLimitWaitMs?: number },
): Promise<OpenAIImageResult | null> {
  const maxWait = options?.maxRateLimitWaitMs ?? 600_000;
  const deadline = Date.now() + maxWait;

  for (;;) {
    try {
      return await editOnce(
        apiKey,
        model,
        mimeType,
        imageBase64,
        prompt,
        timeoutMs,
      );
    } catch (e) {
      if (e instanceof OpenAIRateLimitError) {
        const suggested = e.suggestedWaitSec;
        const waitMs = Math.min(
          180_000,
          Math.max(2_000, Math.ceil((suggested ?? 15) * 1000) + 500),
        );
        if (Date.now() + waitMs > deadline) {
          throw new Error(
            `${e.message} (gave up after ${Math.round(maxWait / 1000)}s of retries)`,
          );
        }
        if (process.env.NODE_ENV === "development") {
          console.log("[openai] rate limited, waiting ms", waitMs);
        }
        await sleep(waitMs);
        continue;
      }
      throw e;
    }
  }
}

/**
 * Image-to-image outline using OpenAI Images Edits (GPT Image models).
 */
export async function generateOutlineImageOpenAI(
  apiKey: string,
  model: string,
  mimeType: string,
  imageBase64: string,
  timeoutMs: number,
): Promise<OpenAIImageResult> {
  const attempts: { label: string; prompt: string }[] = [
    { label: "full", prompt: OUTLINE_IMAGE_PROMPT },
    { label: "short", prompt: OUTLINE_IMAGE_PROMPT_SHORT },
  ];

  const errors: string[] = [];

  for (const att of attempts) {
    try {
      if (process.env.NODE_ENV === "development") {
        console.log("[openai] attempt", att.label);
      }
      const image = await editOnceRespectingRateLimit(
        apiKey,
        model,
        mimeType,
        imageBase64,
        att.prompt,
        timeoutMs,
      );
      if (image) return image;
      errors.push(`${att.label} (no image in response)`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${att.label}: ${msg}`);
    }
  }

  throw new Error(
    `OpenAI returned no image after ${attempts.length} attempts. ${errors.join(" | ")}`,
  );
}
