"use client";

import {
  calculateDimensions,
  calculateSavings,
  canvasToBlob,
  ProcessOptions,
  ProcessResult,
} from "./converter";

export type PdfDpiOption = 150 | 300 | 450;

export interface ExtractedPdfPage {
  file: File;
  pageNumber: number;
  totalPages: number;
  dpi: number;
}

export interface CompressedPdfOutput {
  result: ProcessResult;
  origPreviewUrl: string;
}

const MAX_CANVAS_DIMENSION = 8192;

export function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

/**
 * Extracts each PDF page as a lossless high-DPI PNG File so that downstream
 * JPEG/WebP conversion performs only a single compression pass (zero double-compression blur).
 */
export async function extractPdfPagesAsLosslessImages(
  pdfFile: File,
  dpi: PdfDpiOption = 300,
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<ExtractedPdfPage[]> {
  const pdfjsLib = await import("pdfjs-dist");

  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  }

  const arrayBuffer = await pdfFile.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: arrayBuffer,
    cMapPacked: true,
    useSystemFonts: true,
  });

  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;
  const extractedImages: ExtractedPdfPage[] = [];

  // PDF base resolution is 72 DPI
  const requestedScale = dpi / 72;

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    onProgress?.(pageNum, numPages);

    const page = await pdfDoc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });

    // Clamp scale safely if the page is unusually large so browser canvas doesn't overflow
    const maxDimScale = Math.min(
      MAX_CANVAS_DIMENSION / baseViewport.width,
      MAX_CANVAS_DIMENSION / baseViewport.height
    );
    const effectiveScale = Math.min(requestedScale, maxDimScale);
    const viewport = page.getViewport({ scale: effectiveScale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) {
      throw new Error("Gagal membuat konteks Canvas 2D untuk merender PDF.");
    }

    // Pure white background
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Render using print intent for maximum vector & text sharpness
    await page.render({
      canvasContext: ctx,
      viewport,
      canvas,
      intent: "print",
    }).promise;

    // Export as lossless PNG to avoid double-compression artifacts before final JPEG encoding
    const pageBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error(`Gagal mengekspor halaman ${pageNum} dari PDF.`));
        },
        "image/png"
      );
    });

    const baseName = pdfFile.name.replace(/\.[^/.]+$/, "");
    const pageFileName =
      numPages > 1 ? `${baseName}_hal_${pageNum}.png` : `${baseName}.png`;

    const imageFile = new File([pageBlob], pageFileName, {
      type: "image/png",
      lastModified: Date.now(),
    });

    extractedImages.push({
      file: imageFile,
      pageNumber: pageNum,
      totalPages: numPages,
      dpi,
    });
  }

  return extractedImages;
}

function resizeCanvas(
  sourceCanvas: HTMLCanvasElement,
  width: number,
  height: number
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Canvas 2D context tidak tersedia");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(sourceCanvas, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Compresses a multi-page PDF into a smaller, sharp PDF file.
 * Supports both Quality (%) mode and Target File Size (KB/MB) mode.
 */
export async function compressPdfToPdf(
  pdfFile: File,
  options: ProcessOptions = {},
  dpi: PdfDpiOption = 300,
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<CompressedPdfOutput> {
  const pdfjsLib = await import("pdfjs-dist");
  const { PDFDocument } = await import("pdf-lib");

  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  }

  const arrayBuffer = await pdfFile.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: arrayBuffer,
    cMapPacked: true,
    useSystemFonts: true,
  });

  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;
  const outPdf = await PDFDocument.create();

  const requestedScale = dpi / 72;
  const mode = options.mode || "quality";
  const quality = options.quality !== undefined ? options.quality : 0.85;

  // Reserve small PDF object/header overhead (~2 KB per page + 4 KB)
  const totalTargetBytes = options.targetSizeBytes || 500 * 1024;
  const perPageBudgetBytes = Math.max(
    12 * 1024,
    Math.floor((totalTargetBytes - 4096) / Math.max(1, numPages)) - 1500
  );

  let firstPageOrigPreviewUrl = "";
  let firstPageCompPreviewUrl = "";
  let firstOrigWidth = 0;
  let firstOrigHeight = 0;
  let firstOutWidth = 0;
  let firstOutHeight = 0;
  let avgQuality = 0;

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    onProgress?.(pageNum, numPages);

    const page = await pdfDoc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const maxDimScale = Math.min(
      MAX_CANVAS_DIMENSION / baseViewport.width,
      MAX_CANVAS_DIMENSION / baseViewport.height
    );
    const effectiveScale = Math.min(requestedScale, maxDimScale);
    const viewport = page.getViewport({ scale: effectiveScale });

    const renderCanvas = document.createElement("canvas");
    renderCanvas.width = Math.floor(viewport.width);
    renderCanvas.height = Math.floor(viewport.height);

    const ctx = renderCanvas.getContext("2d", { alpha: false });
    if (!ctx) {
      throw new Error("Gagal membuat konteks Canvas 2D untuk merender PDF.");
    }

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, renderCanvas.width, renderCanvas.height);

    await page.render({
      canvasContext: ctx,
      viewport,
      canvas: renderCanvas,
      intent: "print",
    }).promise;

    if (pageNum === 1) {
      firstOrigWidth = renderCanvas.width;
      firstOrigHeight = renderCanvas.height;
      const origPngBlob = await canvasToBlob(renderCanvas, "image/png");
      firstPageOrigPreviewUrl = URL.createObjectURL(origPngBlob);
    }

    let { width: targetW, height: targetH } = calculateDimensions(
      renderCanvas.width,
      renderCanvas.height,
      options
    );
    let workingCanvas =
      targetW !== renderCanvas.width || targetH !== renderCanvas.height
        ? resizeCanvas(renderCanvas, targetW, targetH)
        : renderCanvas;

    let pageJpegBlob: Blob | null = null;
    let pageQ = quality;

    if (mode === "quality") {
      pageJpegBlob = await canvasToBlob(workingCanvas, "image/jpeg", pageQ);
    } else {
      let lowQ = 0.08;
      let highQ = 0.96;
      for (let i = 0; i < 6; i++) {
        const midQ = (lowQ + highQ) / 2;
        const testBlob = await canvasToBlob(workingCanvas, "image/jpeg", midQ);
        if (testBlob.size <= perPageBudgetBytes) {
          pageJpegBlob = testBlob;
          pageQ = midQ;
          lowQ = midQ;
        } else {
          highQ = midQ;
        }
      }

      let scaleDown = 0;
      while ((!pageJpegBlob || pageJpegBlob.size > perPageBudgetBytes) && scaleDown < 5) {
        targetW = Math.max(1, Math.round(targetW * 0.8));
        targetH = Math.max(1, Math.round(targetH * 0.8));
        workingCanvas = resizeCanvas(renderCanvas, targetW, targetH);

        const testBlob = await canvasToBlob(workingCanvas, "image/jpeg", 0.65);
        if (testBlob.size <= perPageBudgetBytes) {
          pageJpegBlob = testBlob;
          pageQ = 0.65;
          break;
        }
        const minBlob = await canvasToBlob(workingCanvas, "image/jpeg", 0.3);
        if (minBlob.size <= perPageBudgetBytes) {
          pageJpegBlob = minBlob;
          pageQ = 0.3;
          break;
        }
        scaleDown++;
      }

      if (!pageJpegBlob) {
        pageJpegBlob = await canvasToBlob(workingCanvas, "image/jpeg", 0.2);
        pageQ = 0.2;
      }
    }

    if (pageNum === 1) {
      firstOutWidth = workingCanvas.width;
      firstOutHeight = workingCanvas.height;
      firstPageCompPreviewUrl = URL.createObjectURL(pageJpegBlob);
    }

    avgQuality += pageQ;

    const jpgBytes = await pageJpegBlob.arrayBuffer();
    const embeddedJpg = await outPdf.embedJpg(jpgBytes);

    // Keep original PDF physical page dimensions in PDF points
    const pdfPage = outPdf.addPage([baseViewport.width, baseViewport.height]);
    pdfPage.drawImage(embeddedJpg, {
      x: 0,
      y: 0,
      width: baseViewport.width,
      height: baseViewport.height,
    });
  }

  const pdfBytes = await outPdf.save({ useObjectStreams: true });
  const pdfBlob = new Blob([new Uint8Array(pdfBytes)], { type: "application/pdf" });
  const pdfUrl = URL.createObjectURL(pdfBlob);
  const savings = calculateSavings(pdfFile.size, pdfBlob.size);

  return {
    origPreviewUrl: firstPageOrigPreviewUrl,
    result: {
      blob: pdfBlob,
      url: pdfUrl,
      previewUrl: firstPageCompPreviewUrl,
      origSize: pdfFile.size,
      compressedSize: pdfBlob.size,
      origWidth: firstOrigWidth,
      origHeight: firstOrigHeight,
      width: firstOutWidth,
      height: firstOutHeight,
      quality: Math.round((avgQuality / numPages) * 100),
      savings,
      mimeType: "application/pdf",
      pageCount: numPages,
    },
  };
}
