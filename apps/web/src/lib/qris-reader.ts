import { parseQris } from "./qris-emv";

export type QrisFileDetection =
  | { status: "found"; payload: string }
  | { status: "unsupported" }
  | { status: "not_found" }
  | { status: "invalid"; error: string };

type DetectedBarcode = { rawValue?: string };
type DetectorLike = { detect: (source: ImageBitmap | HTMLImageElement | HTMLCanvasElement) => Promise<DetectedBarcode[]> };
type DetectorConstructor = (new (options: { formats: string[] }) => DetectorLike) & {
  getSupportedFormats?: () => Promise<string[]>;
};

function getBarcodeDetector(): DetectorConstructor | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
}

export function isQrCameraScanSupported(): boolean {
  const Detector = getBarcodeDetector();
  return Boolean(Detector);
}

async function loadImageSource(file: File): Promise<{
  source: ImageBitmap | HTMLImageElement;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, cleanup: () => bitmap.close() };
    } catch {
      // Some browsers reject image formats in createImageBitmap; use the image element fallback.
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Foto QRIS tidak dapat dibuka sebagai gambar."));
      element.src = objectUrl;
    });
    return { source: image, cleanup: () => URL.revokeObjectURL(objectUrl) };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

function createPaddedCanvas(source: ImageBitmap | HTMLImageElement): HTMLCanvasElement | null {
  const width = source.width;
  const height = source.height;
  if (!width || !height) return null;

  const scale = Math.min(1, 1600 / Math.max(width, height));
  const contentWidth = Math.max(1, Math.round(width * scale));
  const contentHeight = Math.max(1, Math.round(height * scale));
  const padding = Math.max(24, Math.round(Math.max(contentWidth, contentHeight) * 0.12));
  const canvas = document.createElement("canvas");
  canvas.width = contentWidth + padding * 2;
  canvas.height = contentHeight + padding * 2;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, padding, padding, contentWidth, contentHeight);
  return canvas;
}

export async function detectQrisFromFile(file: File): Promise<QrisFileDetection> {
  const Detector = getBarcodeDetector();
  if (!Detector) return { status: "unsupported" };

  try {
    if (typeof Detector.getSupportedFormats === "function") {
      const supported = await Detector.getSupportedFormats();
      if (!supported.includes("qr_code")) return { status: "unsupported" };
    }
  } catch {
    // A failing optional capability query should not prevent trying the native detector.
  }

  let cleanup: () => void = () => {};
  try {
    const loaded = await loadImageSource(file);
    cleanup = loaded.cleanup;
    const detector = new Detector({ formats: ["qr_code"] });
    let results = await detector.detect(loaded.source);
    if (!results.length) {
      const padded = createPaddedCanvas(loaded.source);
      if (padded) results = await detector.detect(padded);
    }

    let invalidPayload = false;
    for (const result of results) {
      const value = result.rawValue?.trim() ?? "";
      if (!value) continue;
      if (value.startsWith("000201") && parseQris(value).valid) {
        return { status: "found", payload: value };
      }
      invalidPayload = true;
    }
    return invalidPayload
      ? { status: "invalid", error: "QR terbaca, tetapi teksnya bukan payload QRIS EMVCo yang valid. Periksa QRIS atau tempel teks 000201... secara manual." }
      : { status: "not_found" };
  } catch (error) {
    return {
      status: "invalid",
      error: error instanceof Error ? error.message : "Foto QRIS tidak dapat dibaca. Coba foto yang lebih jelas dan utuh.",
    };
  } finally {
    cleanup();
  }
}
