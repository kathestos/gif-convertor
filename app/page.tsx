import { GifOutlineConverter } from "@/components/GifOutlineConverter";

export default function Home() {
  return (
    <div className="flex min-h-full flex-col bg-zinc-50 px-4 py-12 dark:bg-zinc-950">
      <div className="mx-auto mb-10 max-w-2xl text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          Exercise GIF → outline GIF
        </h1>
        <p className="mt-3 text-balance text-zinc-600 dark:text-zinc-400">
          Upload an animated GIF of someone exercising. Each frame is processed
          with Google Gemini 3 image models (default{" "}
          <code className="rounded bg-zinc-200 px-1.5 py-0.5 text-xs dark:bg-zinc-800">
            gemini-3.1-flash-image-preview
          </code>
          ; retries may use{" "}
          <code className="rounded bg-zinc-200 px-1.5 py-0.5 text-xs dark:bg-zinc-800">
            gemini-3-pro-image-preview
          </code>
          ) into a black body outline on a white background, then reassembled
          into a GIF at the same resolution and timing.
        </p>
      </div>
      <GifOutlineConverter />
    </div>
  );
}
