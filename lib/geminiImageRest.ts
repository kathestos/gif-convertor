import { setDefaultResultOrder } from "node:dns";

import {
  OUTLINE_IMAGE_PROMPT,
  OUTLINE_IMAGE_PROMPT_SHORT,
} from "@/lib/outlinePrompt";

try {
  setDefaultResultOrder("ipv4first");
} catch {
  /* ignore */
}

export type GeminiImageResult = { imageBase64: string; mimeType: string };

type InlineBlob = {
  mimeType?: string;
  mime_type?: string;
  data?: string;
};

type Part = {
  text?: string;
  inlineData?: InlineBlob;
  inline_data?: InlineBlob;
};

function getInline(part: Part): InlineBlob | undefined {
  return part.inlineData ?? part.inline_data;
}

function extractImageFromResponse(json: unknown): GeminiImageResult | null {
  if (!json || typeof json !== "object") return null;
  const root = json as Record<string, unknown>;
  const candidates = root.candidates as
    | Array<{
        content?: { parts?: Part[] };
        finishReason?: string;
        finish_reason?: string;
      }>
    | undefined;

  if (!candidates?.length) return null;

  for (const cand of candidates) {
    const parts = cand.content?.parts;
    if (!parts?.length) continue;
    for (const part of parts) {
      const blob = getInline(part);
      const data = blob?.data;
      if (data) {
        const mime =
          blob.mimeType ?? blob.mime_type ?? "image/png";
        return { imageBase64: data, mimeType: mime };
      }
    }
  }
  return null;
}

function readGeminiError(json: unknown): string | null {
  if (!json || typeof json !== "object") return null;
  const e = (json as { error?: { message?: string; status?: string; code?: number } })
    .error;
  if (e?.message) return e.message;
  return null;
}

type Modality = "TEXT" | "IMAGE";

function buildBody(
  prompt: string,
  mimeType: string,
  imageBase64: string,
  modalities: Modality[],
) {
  return {
    contents: [
      {
        role: "user",
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType,
              data: imageBase64,
            },
          },
        ],
      },
    ],
    generationConfig: {
      responseModalities: modalities,
    },
  };
}

async function generateOnce(
  apiKey: string,
  model: string,
  prompt: string,
  mimeType: string,
  imageBase64: string,
  timeoutMs: number,
  modalities: Modality[],
): Promise<GeminiImageResult | null> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildBody(prompt, mimeType, imageBase64, modalities)),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const rawText = await res.text();
  let json: unknown;
  try {
    json = rawText.length ? JSON.parse(rawText) : {};
  } catch {
    throw new Error(
      `Gemini returned non-JSON (HTTP ${res.status}): ${rawText.slice(0, 280)}`,
    );
  }

  const apiErr = readGeminiError(json);
  if (!res.ok) {
    throw new Error(apiErr ?? `Gemini API HTTP ${res.status}`);
  }
  if (apiErr) {
    throw new Error(apiErr);
  }

  const blocked = (json as { promptFeedback?: { blockReason?: string } })
    .promptFeedback;
  if (blocked?.blockReason) {
    throw new Error(`Prompt blocked: ${blocked.blockReason}`);
  }

  return extractImageFromResponse(json);
}

/**
 * IMAGE_OTHER / empty image is common and often fixed by retrying with different
 * responseModalities, a shorter prompt, or the other Gemini 3.x image model
 * (3.1 Flash Image vs 3 Pro Image).
 */
export async function generateOutlineImageRest(
  apiKey: string,
  model: string,
  mimeType: string,
  imageBase64: string,
  timeoutMs: number,
  options?: { fallbackModel?: string | null },
): Promise<GeminiImageResult> {
  const fallbackModel = options?.fallbackModel ?? null;

  const attempts: Array<{
    label: string;
    model: string;
    modalities: Modality[];
    prompt: string;
  }> = [
    { label: "IMAGE+full", model, modalities: ["IMAGE"], prompt: OUTLINE_IMAGE_PROMPT },
    {
      label: "TEXT+IMAGE+full",
      model,
      modalities: ["TEXT", "IMAGE"],
      prompt: OUTLINE_IMAGE_PROMPT,
    },
    {
      label: "IMAGE+short",
      model,
      modalities: ["IMAGE"],
      prompt: OUTLINE_IMAGE_PROMPT_SHORT,
    },
    {
      label: "TEXT+IMAGE+short",
      model,
      modalities: ["TEXT", "IMAGE"],
      prompt: OUTLINE_IMAGE_PROMPT_SHORT,
    },
  ];

  if (fallbackModel && fallbackModel !== model) {
    attempts.push(
      {
        label: `IMAGE+full@${fallbackModel}`,
        model: fallbackModel,
        modalities: ["IMAGE"],
        prompt: OUTLINE_IMAGE_PROMPT,
      },
      {
        label: `TEXT+IMAGE+short@${fallbackModel}`,
        model: fallbackModel,
        modalities: ["TEXT", "IMAGE"],
        prompt: OUTLINE_IMAGE_PROMPT_SHORT,
      },
    );
  }

  const perAttempt = Math.min(
    120_000,
    Math.max(40_000, Math.floor(timeoutMs / Math.max(attempts.length, 1))),
  );

  const errors: string[] = [];

  for (const att of attempts) {
    try {
      if (process.env.NODE_ENV === "development") {
        console.log("[gemini] attempt", att.label);
      }
      const image = await generateOnce(
        apiKey,
        att.model,
        att.prompt,
        mimeType,
        imageBase64,
        perAttempt,
        att.modalities,
      );
      if (image) return image;
      const fr = " (no inline image in response)";
      errors.push(`${att.label}${fr}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${att.label}: ${msg}`);
    }
  }

  throw new Error(
    `Gemini returned no image after ${attempts.length} attempts. Last issues: ${errors.slice(-4).join(" | ")}`,
  );
}
