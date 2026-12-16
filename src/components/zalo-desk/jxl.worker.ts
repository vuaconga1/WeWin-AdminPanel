import decode from "@jsquash/jxl/decode.js";

// Keep the WebAssembly decoder off the chat thread, even for full-size photos.
self.onmessage = async ({ data: url }: MessageEvent<string>) => {
  try {
    const response = await fetch(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error("IMAGE_UNAVAILABLE");
    const image = await decode(await response.arrayBuffer());
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext("2d")!.putImageData(image, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.95 });
    self.postMessage({ url, blob });
  } catch {
    self.postMessage({ url, blob: null });
  }
};
