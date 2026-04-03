import { NextResponse } from "next/server";

import { sanitizeApiKey } from "@/lib/envUtils";
import { generateOutlineImageRest } from "@/lib/geminiImageRest";
import {
  GEMINI_31_FLASH_IMAGE_PREVIEW,
  resolveFallbackImageModel,
} from "@/lib/geminiModels";
import { generateOutlineImageOpenAI } from "@/lib/openaiImageEdit";
import { OPENAI_DEFAULT_IMAGE_MODEL } from "@/lib/openaiModels";

export const runtime = "nodejs";

export const maxDuration = 420;

const DEFAULT_MODEL = GEMINI_31_FLASH_IMAGE_PREVIEW;

function getApiTimeoutMs(): number {
  const raw = process.env.OUTLINE_API_TIMEOUT_MS;
  const n = raw ? Number.parseInt(raw, 10) : 360_000;
  return Number.isFinite(n) && n >= 60_000 ? n : 360_000;
}

function stripBase64Prefix(data: string): string {
  const m = /^data:image\/\w+;base64,(.+)$/i.exec(data);
  return m ? m[1] : data;
}

function getGeminiModel(): string {
  return process.env.GEMINI_IMAGE_MODEL?.trim() || DEFAULT_MODEL;
}

function getOpenAIModel(): string {
  return process.env.OPENAI_IMAGE_MODEL?.trim() || OPENAI_DEFAULT_IMAGE_MODEL;
}

export async function GET() {
  return NextResponse.json({
    geminiModel: getGeminiModel(),
    openaiModel: getOpenAIModel(),
  });
}

export async function POST(req: Request) {
  try {
    let body: {
      imageBase64: string;
      mimeType?: string;
      provider?: "gemini" | "openai";
    };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const { imageBase64, mimeType = "image/png", provider = "gemini" } = body;
    if (!imageBase64) {
      return NextResponse.json(
        { error: "Missing imageBase64" },
        { status: 400 },
      );
    }

    if (provider !== "gemini" && provider !== "openai") {
      return NextResponse.json(
        { error: "Invalid provider (use \"gemini\" or \"openai\")" },
        { status: 400 },
      );
    }

    const rawB64 = stripBase64Prefix(imageBase64);
    const apiTimeoutMs = getApiTimeoutMs();

    if (provider === "openai") {
      const apiKey = sanitizeApiKey(process.env.OPENAI_API_KEY);
      if (!apiKey) {
        return NextResponse.json(
          {
            error:
              "Missing OPENAI_API_KEY. Add it to .env (no extra quotes). Restart `npm run dev`.",
          },
          { status: 500 },
        );
      }

      const model = getOpenAIModel();

      if (process.env.NODE_ENV === "development") {
        console.log("[outline-frame] start openai", {
          model,
          timeoutMs: apiTimeoutMs,
          inputChars: rawB64.length,
        });
      }

      const { imageBase64: outB64, mimeType: outMime } =
        await generateOutlineImageOpenAI(
          apiKey,
          model,
          mimeType,
          rawB64,
          apiTimeoutMs,
        );

      return NextResponse.json({
        imageBase64: outB64,
        mimeType: outMime,
        model,
        provider: "openai",
      });
    }

    const apiKey = sanitizeApiKey(process.env.GOOGLE_API_KEY);
    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            "Missing GOOGLE_API_KEY. Add it to .env (no extra quotes). Restart `npm run dev`.",
        },
        { status: 500 },
      );
    }

    const model = getGeminiModel();

    if (process.env.NODE_ENV === "development") {
      console.log("[outline-frame] start gemini", {
        model,
        timeoutMs: apiTimeoutMs,
        inputChars: rawB64.length,
      });
    }

    const fallbackModel = resolveFallbackImageModel(
      model,
      process.env.GEMINI_IMAGE_MODEL_FALLBACK,
    );

    const { imageBase64: outB64, mimeType: outMime } =
      await generateOutlineImageRest(
        apiKey,
        model,
        mimeType,
        rawB64,
        apiTimeoutMs,
        { fallbackModel },
      );

    return NextResponse.json({
      imageBase64: outB64,
      mimeType: outMime,
      model,
      provider: "gemini",
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (process.env.NODE_ENV === "development") {
      console.error("[outline-frame] error:", message);
      if (e instanceof Error && e.stack) console.error(e.stack);
    }
    const isAbort =
      e instanceof Error &&
      (e.name === "TimeoutError" ||
        e.name === "AbortError" ||
        message.toLowerCase().includes("abort"));
    return NextResponse.json(
      {
        error: isAbort
          ? `Image request timed out after ${getApiTimeoutMs() / 1000}s. Try another model or raise OUTLINE_API_TIMEOUT_MS.`
          : message,
      },
      { status: isAbort ? 504 : 500 },
    );
  }
}
