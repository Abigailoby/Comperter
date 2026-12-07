"use client";

import {
  calculateSavings,
  canvasToBlob,
  DOCX_MIME,
  loadImage,
  drawToCanvas,
  ProcessOptions,
  ProcessResult,
} from "./converter";
import { PdfDpiOption } from "./pdf-helper";

interface RawTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  hasEOL?: boolean;
}

interface TextLine {
  y: number;
  avgFontSize: number;
  minX: number;
  items: RawTextItem[];
}

const MAX_CANVAS_DIMENSION = 8192;

function detectFontStyle(fontName: string, fontFamily?: string): { bold: boolean; italic: boolean } {
  const combined = `${fontName} ${fontFamily || ""}`;
  const bold = /bold|black|heavy|semibold|demi|medi/i.test(combined);
  const italic = /italic|oblique|slant/i.test(combined);
  return { bold, italic };
}

function groupItemsIntoLines(items: RawTextItem[]): TextLine[] {
  if (items.length === 0) return [];

  // Sort top-to-bottom (higher y first in PDF coordinate space), then left-to-right
  const sorted = [...items].sort((a, b) => {
    const tol = Math.max(2, Math.min(a.fontSize, b.fontSize) * 0.45);
    if (Math.abs(b.y - a.y) > tol) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: TextLine[] = [];

  for (const item of sorted) {
    const lastLine = lines[lines.length - 1];
    const tol = lastLine ? Math.max(2, lastLine.avgFontSize * 0.45) : 4;

    if (lastLine && Math.abs(lastLine.y - item.y) <= tol) {
      lastLine.items.push(item);
      lastLine.avgFontSize =
        lastLine.items.reduce((sum, it) => sum + it.fontSize, 0) / lastLine.items.length;
      lastLine.minX = Math.min(lastLine.minX, item.x);
    } else {
      lines.push({
        y: item.y,
        avgFontSize: item.fontSize,
        minX: item.x,
        items: [item],
      });
    }
  }

  // Ensure each line's items are strictly ordered left-to-right
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
  }

  return lines;
}

export async function convertPdfToWord(
  pdfFile: File,
  dpi: PdfDpiOption = 300,
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<{ result: ProcessResult; origPreviewUrl: string }> {
  const pdfjsLib = await import("pdfjs-dist");
  const {
    Document,
    HeadingLevel,
    ImageRun,
    Packer,
    Paragraph,
    TextRun,
  } = await import("docx");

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

  let firstPageOrigPreviewUrl = "";
  let firstPageWidth = 0;
  let firstPageHeight = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sections: any[] = [];

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    onProgress?.(pageNum, numPages);

    const page = await pdfDoc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });

    // Generate preview image for page 1 (used in card thumbnail & CompareModal)
    if (pageNum === 1) {
      const previewScale = Math.min(2.0, MAX_CANVAS_DIMENSION / Math.max(baseViewport.width, baseViewport.height));
      const previewVp = page.getViewport({ scale: previewScale });
      const previewCanvas = document.createElement("canvas");
      previewCanvas.width = Math.floor(previewVp.width);
      previewCanvas.height = Math.floor(previewVp.height);
      const pCtx = previewCanvas.getContext("2d", { alpha: false });
      if (pCtx) {
        pCtx.fillStyle = "#FFFFFF";
        pCtx.fillRect(0, 0, previewCanvas.width, previewCanvas.height);
        await page.render({
          canvasContext: pCtx,
          viewport: previewVp,
          canvas: previewCanvas,
          intent: "print",
        }).promise;
        firstPageWidth = previewCanvas.width;
        firstPageHeight = previewCanvas.height;
        const previewBlob = await canvasToBlob(previewCanvas, "image/png");
        firstPageOrigPreviewUrl = URL.createObjectURL(previewBlob);
      }
    }

    const textContent = await page.getTextContent();
    const styles = (textContent.styles || {}) as Record<string, { fontFamily?: string }>;

    const rawItems: RawTextItem[] = [];
    let totalExtractedChars = 0;

    for (const item of textContent.items) {
      if (!("str" in item)) continue;
      const str = item.str;
      if (!str || !str.trim()) {
        // Keep single space if it's meaningful between runs
        if (str === " " && rawItems.length > 0) {
          rawItems[rawItems.length - 1].str += " ";
        }
        continue;
      }

      const tx = item.transform;
      const fontSize = Math.max(6, Math.hypot(tx[0], tx[1]) || Math.abs(tx[3]) || 11);
      const styleInfo = styles[item.fontName];
      const { bold, italic } = detectFontStyle(item.fontName || "", styleInfo?.fontFamily);

      totalExtractedChars += str.trim().length;
      rawItems.push({
        str,
        x: tx[4],
        y: tx[5],
        width: item.width || 0,
        height: item.height || fontSize,
        fontSize,
        bold,
        italic,
        hasEOL: item.hasEOL,
      });
    }

    // Page dimensions in twips (1 pt = 20 twips)
    const pageWidthTwips = Math.round(baseViewport.width * 20);
    const pageHeightTwips = Math.round(baseViewport.height * 20);
    const marginTwips = 720; // 0.5 inch margin

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const children: any[] = [];

    if (totalExtractedChars >= 15) {
      // Digital text-rich PDF: reconstruct editable paragraphs preserving style & layout
      const lines = groupItemsIntoLines(rawItems);

      // Find median body font size
      const fontSizes = lines.map((l) => l.avgFontSize).sort((a, b) => a - b);
      const medianFontSize = fontSizes[Math.floor(fontSizes.length / 2)] || 11;

      // Group consecutive lines into paragraphs based on vertical spacing
      let currentParaLines: TextLine[] = [];

      const flushParagraph = (paraLines: TextLine[], spaceAfterPt = 6) => {
        if (paraLines.length === 0) return;

        const firstLine = paraLines[0];
        const isHeading =
          paraLines.length <= 2 && firstLine.avgFontSize >= medianFontSize * 1.25;

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const runs: any[] = [];

        paraLines.forEach((line, lineIdx) => {
          if (lineIdx > 0) {
            runs.push(new TextRun({ text: " ", size: Math.round(line.avgFontSize * 2) }));
          }

          let prevEndX: number | null = null;

          for (const item of line.items) {
            let prefix = "";
            if (prevEndX !== null) {
              const gap = item.x - prevEndX;
              if (gap > item.fontSize * 1.5) {
                prefix = "    ";
              } else if (gap > item.fontSize * 0.25 && !runs[runs.length - 1]?.text?.endsWith?.(" ")) {
                prefix = " ";
              }
            }

            const halfPoints = Math.min(72, Math.max(14, Math.round(item.fontSize * 2)));
            runs.push(
              new TextRun({
                text: `${prefix}${item.str}`,
                bold: item.bold || isHeading,
                italics: item.italic,
                size: halfPoints,
                font: "Calibri",
              })
            );

            prevEndX = item.x + (item.width || item.str.length * item.fontSize * 0.5);
          }
        });

        const indentPt = Math.max(0, Math.round((firstLine.minX - 36) * 0.5));

        children.push(
          new Paragraph({
            heading: isHeading ? HeadingLevel.HEADING_2 : undefined,
            spacing: {
              after: Math.round(spaceAfterPt * 20),
              line: 276, // 1.15x comfortable line spacing
            },
            indent: indentPt > 10 && indentPt < 200 ? { left: indentPt * 20 } : undefined,
            children: runs,
          })
        );
      };

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const prev = lines[i - 1];

        if (!prev) {
          currentParaLines.push(line);
          continue;
        }

        const verticalGap = prev.y - line.y;
        const lineHeight = Math.max(prev.avgFontSize, line.avgFontSize);
        const isHeadingBoundary =
          prev.avgFontSize >= medianFontSize * 1.25 ||
          line.avgFontSize >= medianFontSize * 1.25;
        const isLargeIndentJump = Math.abs(line.minX - prev.minX) > lineHeight * 2.5;

        if (verticalGap > lineHeight * 1.45 || isHeadingBoundary || isLargeIndentJump) {
          const extraSpacePt = Math.min(18, Math.max(4, Math.round((verticalGap - lineHeight) * 0.5)));
          flushParagraph(currentParaLines, extraSpacePt);
          currentParaLines = [line];
        } else {
          currentParaLines.push(line);
        }
      }

      flushParagraph(currentParaLines, 6);
    } else {
      // Scanned / image-only PDF page: render at high DPI so zero data is lost
      const requestedScale = dpi / 72;
      const maxDimScale = Math.min(
        MAX_CANVAS_DIMENSION / baseViewport.width,
        MAX_CANVAS_DIMENSION / baseViewport.height
      );
      const effectiveScale = Math.min(requestedScale, maxDimScale);
      const vp = page.getViewport({ scale: effectiveScale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) throw new Error("Canvas 2D context tidak tersedia");

      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        viewport: vp,
        canvas,
        intent: "print",
      }).promise;

      const imgBlob = await canvasToBlob(canvas, "image/jpeg", 0.92);
      const imgBuffer = await imgBlob.arrayBuffer();

      // Fit image inside printable Word page area (in pixels at 96 DPI: points * 96 / 72)
      const printableWidthPx = Math.round(((baseViewport.width - 72) * 96) / 72);
      const printableHeightPx = Math.round(((baseViewport.height - 72) * 96) / 72);
      const imgRatio = canvas.width / canvas.height;
      let drawW = printableWidthPx;
      let drawH = Math.round(drawW / imgRatio);
      if (drawH > printableHeightPx) {
        drawH = printableHeightPx;
        drawW = Math.round(drawH * imgRatio);
      }

      children.push(
        new Paragraph({
          children: [
            new ImageRun({
              type: "jpg",
              data: new Uint8Array(imgBuffer),
              transformation: {
                width: Math.max(100, drawW),
                height: Math.max(100, drawH),
              },
            }),
          ],
        })
      );
    }

    sections.push({
      properties: {
        page: {
          size: {
            width: pageWidthTwips,
            height: pageHeightTwips,
          },
          margin: {
            top: marginTwips,
            bottom: marginTwips,
            left: marginTwips,
            right: marginTwips,
          },
        },
      },
      children,
    });
  }

  const doc = new Document({
    creator: "Comperter Pro",
    description: `Converted from ${pdfFile.name}`,
    sections,
  });

  const docxBlob = await Packer.toBlob(doc);
  const docxUrl = URL.createObjectURL(docxBlob);
  const savings = calculateSavings(pdfFile.size, docxBlob.size);

  return {
    origPreviewUrl: firstPageOrigPreviewUrl,
    result: {
      blob: docxBlob,
      url: docxUrl,
      previewUrl: firstPageOrigPreviewUrl,
      origSize: pdfFile.size,
      compressedSize: docxBlob.size,
      origWidth: firstPageWidth,
      origHeight: firstPageHeight,
      width: firstPageWidth,
      height: firstPageHeight,
      quality: 100,
      savings,
      mimeType: DOCX_MIME,
      pageCount: numPages,
    },
  };
}

export async function convertImageToWord(
  fileOrBlob: File | Blob,
  options: ProcessOptions = {}
): Promise<ProcessResult> {
  const { Document, ImageRun, Packer, Paragraph } = await import("docx");

  const img = await loadImage(fileOrBlob);
  const origWidth = img.naturalWidth || img.width;
  const origHeight = img.naturalHeight || img.height;
  const quality = options.quality !== undefined ? options.quality : 0.9;

  const canvas = drawToCanvas(img, origWidth, origHeight, "image/jpeg");
  const jpgBlob = await canvasToBlob(canvas, "image/jpeg", quality);
  const jpgBuffer = await jpgBlob.arrayBuffer();
  const previewUrl = URL.createObjectURL(jpgBlob);

  // Fit inside standard A4 printable width (~620 px at 96 DPI)
  const maxW = 620;
  const maxH = 880;
  const ratio = origWidth / origHeight;
  let drawW = Math.min(origWidth, maxW);
  let drawH = Math.round(drawW / ratio);
  if (drawH > maxH) {
    drawH = maxH;
    drawW = Math.round(drawH * ratio);
  }

  const doc = new Document({
    creator: "Comperter Pro",
    sections: [
      {
        children: [
          new Paragraph({
            children: [
              new ImageRun({
                type: "jpg",
                data: new Uint8Array(jpgBuffer),
                transformation: {
                  width: Math.max(50, drawW),
                  height: Math.max(50, drawH),
                },
              }),
            ],
          }),
        ],
      },
    ],
  });

  const docxBlob = await Packer.toBlob(doc);
  const docxUrl = URL.createObjectURL(docxBlob);
  const savings = calculateSavings(fileOrBlob.size, docxBlob.size);

  return {
    blob: docxBlob,
    url: docxUrl,
    previewUrl,
    origSize: fileOrBlob.size,
    compressedSize: docxBlob.size,
    origWidth,
    origHeight,
    width: origWidth,
    height: origHeight,
    quality: Math.round(quality * 100),
    savings,
    mimeType: DOCX_MIME,
    pageCount: 1,
  };
}
