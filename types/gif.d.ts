declare module "gif.js/dist/gif.js" {
  interface GifOptions {
    workers?: number;
    workerScript?: string;
    width?: number | null;
    height?: number | null;
    quality?: number;
    repeat?: number;
    background?: string;
    dither?: boolean;
    transparent?: string | null;
    debug?: boolean;
  }

  interface AddFrameOptions {
    delay?: number;
    copy?: boolean;
  }

  export default class GIF {
    constructor(options?: GifOptions);
    setOption(key: string, value: unknown): void;
    addFrame(
      image: CanvasRenderingContext2D | ImageData | HTMLCanvasElement,
      options?: AddFrameOptions,
    ): void;
    render(): void;
    abort(): void;
    on(event: "finished", cb: (blob: Blob) => void): this;
    on(event: "progress", cb: (p: number) => void): this;
    on(event: "error", cb: (err: Error) => void): this;
    on(event: string, cb: (...args: unknown[]) => void): this;
  }
}
