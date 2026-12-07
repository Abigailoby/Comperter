export type OutputFormat =
  | "image/jpeg"
  | "image/jpg"
  | "image/webp"
  | "image/png"
  | "application/pdf"
  | "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document" as const;
export type CompressionMode = "quality" | "target_size";

export interface ProcessOptions {
  format?: OutputFormat;
  mode?: CompressionMode;
  quality?: number; // 0.05 to 1.0
  targetSizeBytes?: number;
  resize?: boolean;
  scale?: number | null;
  customWidth?: number | null;
  customHeight?: number | null;
  lockAspectRatio?: boolean;
}

export interface SavingsInfo {
  savedBytes: number;
  savedBytesFormatted: string;
  percent: number;
  isSmaller: boolean;
}

export interface ProcessResult {
  blob: Blob;
  url: string;
  previewUrl?: string;
  origSize: number;
  compressedSize: number;
  origWidth: number;
  origHeight: number;
  width: number;
  height: number;
  quality: number;
  savings: SavingsInfo;
  mimeType: string;
  pageCount?: number;
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

export function calculateSavings(origBytes: number, newBytes: number): SavingsInfo {
  const diff = origBytes - newBytes;
  const percent = origBytes > 0 ? parseFloat(((diff / origBytes) * 100).toFixed(1)) : 0;
  return {
    savedBytes: diff,
    savedBytesFormatted: formatBytes(Math.abs(diff)),
    percent,
    isSmaller: diff > 0,
  };
}

export function loadImage(source: Blob | File | string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const isBlob = typeof source !== "string";
    const url = typeof source !== "string" ? URL.createObjectURL(source) : source;

    img.onload = () => {
      if (isBlob) {
        URL.revokeObjectURL(url);
      }
      resolve(img);
    };
    img.onerror = () => {
      if (isBlob) {
        URL.revokeObjectURL(url);
      }
      reject(new Error("Gagal memuat file gambar: Format tidak valid atau rusak"));
    };
    img.src = url;
  });
}

export function calculateDimensions(
  origWidth: number,
  origHeight: number,
  options: ProcessOptions = {}
): { width: number; height: number } {
  let targetWidth = origWidth;
  let targetHeight = origHeight;

  if (!options.resize) {
    return { width: targetWidth, height: targetHeight };
  }

  const { scale, customWidth, customHeight, lockAspectRatio = true } = options;

  if (customWidth && customHeight) {
    if (lockAspectRatio) {
      const ratio = origWidth / origHeight;
      targetWidth = customWidth;
      targetHeight = Math.round(customWidth / ratio);
    } else {
      targetWidth = customWidth;
      targetHeight = customHeight;
    }
  } else if (customWidth) {
    const ratio = origWidth / origHeight;
    targetWidth = customWidth;
    targetHeight = Math.round(customWidth / ratio);
  } else if (customHeight) {
    const ratio = origWidth / origHeight;
    targetHeight = customHeight;
    targetWidth = Math.round(customHeight * ratio);
  } else if (scale && scale > 0 && scale <= 1) {
    targetWidth = Math.round(origWidth * scale);
    targetHeight = Math.round(origHeight * scale);
  }

  return {
    width: Math.max(1, targetWidth),
    height: Math.max(1, targetHeight),
  };
}

export function drawToCanvas(
  img: HTMLImageElement,
  width: number,
  height: number,
  mimeType = "image/jpeg"
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context tidak tersedia");
  }

  if (mimeType === "image/jpeg" || mimeType === "image/jpg") {
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, width, height);

  return canvas;
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const exportType = mimeType === "image/jpg" ? "image/jpeg" : mimeType;
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Gagal menghasilkan Blob dari Canvas"));
      },
      exportType,
      quality
    );
  });
}

export async function processImage(
  fileOrBlob: File | Blob,
  options: ProcessOptions = {}
): Promise<ProcessResult> {
  const origSize = fileOrBlob.size;
  const img = await loadImage(fileOrBlob);
  const origWidth = img.naturalWidth || img.width;
  const origHeight = img.naturalHeight || img.height;

  let mimeType = options.format || "image/jpeg";
  const isPdfOutput = mimeType === "application/pdf";
  if (mimeType === "image/jpg" || isPdfOutput) mimeType = "image/jpeg";

  const mode: CompressionMode = options.mode || "quality";
  let { width: targetWidth, height: targetHeight } = calculateDimensions(
    origWidth,
    origHeight,
    options
  );

  let finalBlob: Blob | null = null;
  let finalQuality = options.quality !== undefined ? options.quality : 0.8;

  if (mode === "quality") {
    const canvas = drawToCanvas(img, targetWidth, targetHeight, mimeType);
    finalBlob = await canvasToBlob(canvas, mimeType, finalQuality);
  } else {
    const targetBytes = options.targetSizeBytes || 200 * 1024;
    let lowQ = 0.05;
    let highQ = 0.98;
    let bestBlob: Blob | null = null;
    let currentWidth = targetWidth;
    let currentHeight = targetHeight;
    let canvas = drawToCanvas(img, currentWidth, currentHeight, mimeType);

    for (let i = 0; i < 7; i++) {
      const midQ = (lowQ + highQ) / 2;
      const testBlob = await canvasToBlob(canvas, mimeType, midQ);

      if (testBlob.size <= targetBytes) {
        bestBlob = testBlob;
        finalQuality = midQ;
        lowQ = midQ;
      } else {
        highQ = midQ;
      }
    }

    let scaleDownIterations = 0;
    while ((!bestBlob || bestBlob.size > targetBytes) && scaleDownIterations < 6) {
      currentWidth = Math.max(1, Math.round(currentWidth * 0.82));
      currentHeight = Math.max(1, Math.round(currentHeight * 0.82));
      canvas = drawToCanvas(img, currentWidth, currentHeight, mimeType);

      const testBlob = await canvasToBlob(canvas, mimeType, 0.7);
      if (testBlob.size <= targetBytes) {
        bestBlob = testBlob;
        finalQuality = 0.7;
        break;
      } else {
        const minQBlob = await canvasToBlob(canvas, mimeType, 0.25);
        if (minQBlob.size <= targetBytes) {
          bestBlob = minQBlob;
          finalQuality = 0.25;
          break;
        }
      }
      scaleDownIterations++;
    }

    if (!bestBlob) {
      bestBlob = await canvasToBlob(canvas, mimeType, 0.1);
      finalQuality = 0.1;
    }

    finalBlob = bestBlob;
    targetWidth = currentWidth;
    targetHeight = currentHeight;
  }

  const compressedUrl = URL.createObjectURL(finalBlob);

  if (isPdfOutput) {
    const { PDFDocument } = await import("pdf-lib");
    const pdfDoc = await PDFDocument.create();
    const jpgBytes = await finalBlob.arrayBuffer();
    const jpgImage = await pdfDoc.embedJpg(jpgBytes);
    const page = pdfDoc.addPage([targetWidth, targetHeight]);
    page.drawImage(jpgImage, {
      x: 0,
      y: 0,
      width: targetWidth,
      height: targetHeight,
    });
    const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
    const pdfBlob = new Blob([new Uint8Array(pdfBytes)], { type: "application/pdf" });
    const pdfUrl = URL.createObjectURL(pdfBlob);
    const pdfSavings = calculateSavings(origSize, pdfBlob.size);

    return {
      blob: pdfBlob,
      url: pdfUrl,
      previewUrl: compressedUrl,
      origSize,
      compressedSize: pdfBlob.size,
      origWidth,
      origHeight,
      width: targetWidth,
      height: targetHeight,
      quality: Math.round(finalQuality * 100),
      savings: pdfSavings,
      mimeType: "application/pdf",
      pageCount: 1,
    };
  }

  const savings = calculateSavings(origSize, finalBlob.size);

  return {
    blob: finalBlob,
    url: compressedUrl,
    previewUrl: compressedUrl,
    origSize,
    compressedSize: finalBlob.size,
    origWidth,
    origHeight,
    width: targetWidth,
    height: targetHeight,
    quality: Math.round(finalQuality * 100),
    savings,
    mimeType,
  };
}

export function getFileExtensionForMime(mimeType: string): string {
  switch (mimeType) {
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return ".docx";
    case "application/pdf":
      return ".pdf";
    case "image/jpg":
      return ".jpg";
    case "image/webp":
      return ".webp";
    case "image/png":
      return ".png";
    case "image/jpeg":
    default:
      return ".jpeg";
  }
}

export function generateTargetFilename(origName: string, mimeType: string): string {
  const base = origName.replace(/\.[^/.]+$/, "");
  const ext = getFileExtensionForMime(mimeType);
  return `${base}_compressed${ext}`;
}
