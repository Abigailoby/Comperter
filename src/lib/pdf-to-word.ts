"use client";

import {
  calculateSavings,
  canvasToBlob,
  DOCX_MIME,
  drawToCanvas,
  loadImage,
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
}

interface LineSegment {
  x: number;
  endX: number;
  items: RawTextItem[];
}

interface TextLine {
  y: number;
  avgFontSize: number;
  minX: number;
  maxX: number;
  items: RawTextItem[];
  segments: LineSegment[];
}

const MAX_CANVAS_DIMENSION = 8192;

function detectFontStyle(fontName: string, fontFamily?: string): { bold: boolean; italic: boolean } {
  const combined = `${fontName} ${fontFamily || ""}`;
  const bold = /bold|black|heavy|semibold|demi|medi/i.test(combined);
  const italic = /italic|oblique|slant/i.test(combined);
  return { bold, italic };
}

function splitLineIntoSegments(items: RawTextItem[]): LineSegment[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const segments: LineSegment[] = [];

  for (const item of sorted) {
    const itemWidth = item.width || item.str.length * item.fontSize * 0.5;
    const itemEndX = item.x + itemWidth;
    const lastSeg = segments[segments.length - 1];

    if (!lastSeg) {
      segments.push({ x: item.x, endX: itemEndX, items: [item] });
      continue;
    }

    const gap = item.x - lastSeg.endX;
    // Large horizontal gap indicates a separate column or right-aligned date/value
    if (gap > Math.max(24, item.fontSize * 2.2)) {
      segments.push({ x: item.x, endX: itemEndX, items: [item] });
    } else {
      lastSeg.items.push(item);
      lastSeg.endX = Math.max(lastSeg.endX, itemEndX);
    }
  }

  return segments;
}

function groupItemsIntoLines(items: RawTextItem[]): TextLine[] {
  if (items.length === 0) return [];

  const sorted = [...items].sort((a, b) => {
    const tol = Math.max(2, Math.min(a.fontSize, b.fontSize) * 0.45);
    if (Math.abs(b.y - a.y) > tol) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: TextLine[] = [];

  for (const item of sorted) {
    const lastLine = lines[lines.length - 1];
    const tol = lastLine ? Math.max(2, lastLine.avgFontSize * 0.45) : 4;
    const itemEndX = item.x + (item.width || item.str.length * item.fontSize * 0.5);

    if (lastLine && Math.abs(lastLine.y - item.y) <= tol) {
      lastLine.items.push(item);
      lastLine.avgFontSize =
        lastLine.items.reduce((sum, it) => sum + it.fontSize, 0) / lastLine.items.length;
      lastLine.minX = Math.min(lastLine.minX, item.x);
      lastLine.maxX = Math.max(lastLine.maxX, itemEndX);
    } else {
      lines.push({
        y: item.y,
        avgFontSize: item.fontSize,
        minX: item.x,
        maxX: itemEndX,
        items: [item],
        segments: [],
      });
    }
  }

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.segments = splitLineIntoSegments(line.items);
  }

  return lines;
}

function isListStart(text: string): boolean {
  const trimmed = text.trimStart();
  return /^([•●○▪▫\-*]|\d+[.)]|[a-zA-Z][.)])\s+/.test(trimmed);
}

async function runOcrOnCanvas(
  canvas: HTMLCanvasElement,
  onOcrProgress?: (pct: number) => void
): Promise<string[]> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker(["eng", "ind"], 1, {
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        onOcrProgress?.(Math.round(m.progress * 100));
      }
    },
  });

  try {
    const { data } = await worker.recognize(canvas);
    const rawText = (data.text || "").trim();
    if (!rawText) return [];
    return rawText
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l, idx, arr) => l.length > 0 || (idx > 0 && arr[idx - 1].length > 0));
  } finally {
    await worker.terminate();
  }
}

export async function convertPdfToWord(
  pdfFile: File,
  dpi: PdfDpiOption = 300,
  onProgress?: (currentPage: number, totalPages: number, detail?: string) => void
): Promise<{ result: ProcessResult; origPreviewUrl: string }> {
  const pdfjsLib = await import("pdfjs-dist");
  const {
    AlignmentType,
    BorderStyle,
    Document,
    ImageRun,
    Packer,
    Paragraph,
    TabStopPosition,
    TabStopType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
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

    // Render page 1 preview thumbnail
    if (pageNum === 1) {
      const previewScale = Math.min(
        2.0,
        MAX_CANVAS_DIMENSION / Math.max(baseViewport.width, baseViewport.height)
      );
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
      });
    }

    const pageWidthTwips = Math.round(baseViewport.width * 20);
    const pageHeightTwips = Math.round(baseViewport.height * 20);

    // Estimate document left/right margin from body text (fallback to 54pt = 0.75 inch)
    const lines = groupItemsIntoLines(rawItems);
    const bodyLeftXs = lines.map((l) => l.minX).filter((x) => x >= 24 && x <= baseViewport.width * 0.35);
    const estimatedLeftMarginPt =
      bodyLeftXs.length > 0 ? Math.max(36, Math.min(...bodyLeftXs)) : 54;
    const marginTwips = Math.round(estimatedLeftMarginPt * 20);
    const rightTabPosTwips = Math.max(
      3000,
      pageWidthTwips - marginTwips * 2
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const children: any[] = [];

    if (totalExtractedChars >= 5) {
      const fontSizes = lines.map((l) => l.avgFontSize).sort((a, b) => a - b);
      const medianFontSize = fontSizes[Math.floor(fontSizes.length / 2)] || 11;

      const buildRunsForItems = (items: RawTextItem[], forceBold = false) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const runs: any[] = [];
        let prevEndX: number | null = null;

        for (const item of items) {
          let prefix = "";
          if (prevEndX !== null) {
            const gap = item.x - prevEndX;
            const prevText = runs[runs.length - 1]?.options?.text || "";
            if (gap > item.fontSize * 0.22 && !String(prevText).endsWith(" ")) {
              prefix = " ";
            }
          }

          const halfPoints = Math.min(72, Math.max(14, Math.round(item.fontSize * 2)));
          runs.push(
            new TextRun({
              text: `${prefix}${item.str}`,
              bold: item.bold || forceBold,
              italics: item.italic,
              size: halfPoints,
              color: "000000",
              font: "Calibri",
            })
          );

          prevEndX = item.x + (item.width || item.str.length * item.fontSize * 0.5);
        }
        return runs;
      };

      const detectAlignment = (line: TextLine) => {
        const pageW = baseViewport.width;
        const center = (line.minX + line.maxX) / 2;
        const pageCenter = pageW / 2;
        if (
          Math.abs(center - pageCenter) < pageW * 0.06 &&
          line.minX > estimatedLeftMarginPt + 25 &&
          line.maxX < pageW - estimatedLeftMarginPt - 25
        ) {
          return AlignmentType.CENTER;
        }
        if (line.minX > pageW * 0.55 && line.maxX > pageW * 0.78) {
          return AlignmentType.RIGHT;
        }
        return AlignmentType.LEFT;
      };

      const flushTableBlock = (tableLines: TextLine[]) => {
        const maxCols = Math.max(...tableLines.map((l) => l.segments.length));
        const colWidthPct = Math.floor(100 / Math.max(1, maxCols));

        const rows = tableLines.map(
          (line) =>
            new TableRow({
              children: Array.from({ length: maxCols }, (_, colIdx) => {
                const seg = line.segments[colIdx];
                return new TableCell({
                  width: { size: colWidthPct, type: WidthType.PERCENTAGE },
                  borders: {
                    top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
                    bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
                    left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
                    right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
                  },
                  children: [
                    new Paragraph({
                      spacing: { after: 40, before: 20 },
                      children: seg ? buildRunsForItems(seg.items) : [new TextRun({ text: "" })],
                    }),
                  ],
                });
              }),
            })
        );

        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows,
          })
        );
      };

      let currentParaLines: TextLine[] = [];

      const flushParagraph = (paraLines: TextLine[], spaceAfterPt = 6) => {
        if (paraLines.length === 0) return;

        const firstLine = paraLines[0];
        const firstLineText = firstLine.items.map((it) => it.str).join(" ");
        const isHeading =
          paraLines.length <= 2 && firstLine.avgFontSize >= medianFontSize * 1.22;
        const alignment = paraLines.length === 1 ? detectAlignment(firstLine) : AlignmentType.LEFT;

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const runs: any[] = [];
        paraLines.forEach((line, idx) => {
          if (idx > 0) {
            runs.push(new TextRun({ text: " ", size: Math.round(line.avgFontSize * 2) }));
          }
          runs.push(...buildRunsForItems(line.items, isHeading));
        });

        const relIndentPt =
          alignment === AlignmentType.LEFT
            ? Math.max(0, Math.round(firstLine.minX - estimatedLeftMarginPt))
            : 0;
        const isBullet = isListStart(firstLineText);

        children.push(
          new Paragraph({
            alignment,
            spacing: {
              after: Math.round(spaceAfterPt * 20),
              line: 264, // 1.1x clean spacing
            },
            indent:
              isBullet && relIndentPt >= 0
                ? { left: (relIndentPt + 14) * 20, hanging: 14 * 20 }
                : relIndentPt > 8 && relIndentPt < 180
                  ? { left: relIndentPt * 20 }
                  : undefined,
            children: runs,
          })
        );
      };

      let i = 0;
      while (i < lines.length) {
        const line = lines[i];

        // 2-column line (e.g., Job Title on left + Date on right): use clean Right Tab Stop!
        if (line.segments.length === 2) {
          flushParagraph(currentParaLines, 6);
          currentParaLines = [];

          const leftSeg = line.segments[0];
          const rightSeg = line.segments[1];
          const relIndentPt = Math.max(0, Math.round(leftSeg.x - estimatedLeftMarginPt));

          children.push(
            new Paragraph({
              tabStops: [
                {
                  type: TabStopType.RIGHT,
                  position: rightTabPosTwips || TabStopPosition.MAX,
                },
              ],
              spacing: { after: 60, line: 264 },
              indent: relIndentPt > 8 && relIndentPt < 160 ? { left: relIndentPt * 20 } : undefined,
              children: [
                ...buildRunsForItems(leftSeg.items),
                new TextRun({ text: "\t" }),
                ...buildRunsForItems(rightSeg.items),
              ],
            })
          );
          i++;
          continue;
        }

        // 3+ column tabular block: use borderless Table
        if (line.segments.length >= 3) {
          flushParagraph(currentParaLines, 6);
          currentParaLines = [];

          const tableLines: TextLine[] = [line];
          let j = i + 1;
          while (j < lines.length && lines[j].segments.length >= 2) {
            const gap = lines[j - 1].y - lines[j].y;
            if (gap > lines[j].avgFontSize * 3.5) break;
            tableLines.push(lines[j]);
            j++;
          }
          flushTableBlock(tableLines);
          i = j;
          continue;
        }

        const prev = currentParaLines[currentParaLines.length - 1];
        if (!prev) {
          currentParaLines.push(line);
          i++;
          continue;
        }

        const verticalGap = prev.y - line.y;
        const lineHeight = Math.max(prev.avgFontSize, line.avgFontSize);
        const lineText = line.items.map((it) => it.str).join(" ");
        const isHeadingBoundary =
          prev.avgFontSize >= medianFontSize * 1.22 ||
          line.avgFontSize >= medianFontSize * 1.22;
        const isLargeIndentJump = Math.abs(line.minX - prev.minX) > lineHeight * 2.5;
        const isNonLeft = detectAlignment(line) !== AlignmentType.LEFT;

        if (
          verticalGap > lineHeight * 1.48 ||
          isHeadingBoundary ||
          isLargeIndentJump ||
          isListStart(lineText) ||
          isNonLeft
        ) {
          const extraSpacePt = Math.min(
            14,
            Math.max(3, Math.round((verticalGap - lineHeight) * 0.45))
          );
          flushParagraph(currentParaLines, extraSpacePt);
          currentParaLines = [line];
        } else {
          currentParaLines.push(line);
        }
        i++;
      }

      flushParagraph(currentParaLines, 6);
    } else {
      // Scanned / image-only PDF page: run browser OCR (eng+ind) so it becomes editable Word text!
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

      onProgress?.(pageNum, numPages, "OCR 0%");
      const ocrLines = await runOcrOnCanvas(canvas, (pct) => {
        onProgress?.(pageNum, numPages, `OCR ${pct}%`);
      });

      if (ocrLines.length > 0) {
        for (const ocrLine of ocrLines) {
          children.push(
            new Paragraph({
              spacing: { after: 100, line: 264 },
              children: [
                new TextRun({
                  text: ocrLine,
                  size: 22,
                  color: "000000",
                  font: "Calibri",
                }),
              ],
            })
          );
        }
      } else {
        const imgBlob = await canvasToBlob(canvas, "image/jpeg", 0.92);
        const imgBuffer = await imgBlob.arrayBuffer();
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
  const { Document, ImageRun, Packer, Paragraph, TextRun } = await import("docx");

  const img = await loadImage(fileOrBlob);
  const origWidth = img.naturalWidth || img.width;
  const origHeight = img.naturalHeight || img.height;
  const quality = options.quality !== undefined ? options.quality : 0.9;

  const canvas = drawToCanvas(img, origWidth, origHeight, "image/jpeg");
  const jpgBlob = await canvasToBlob(canvas, "image/jpeg", quality);
  const previewUrl = URL.createObjectURL(jpgBlob);

  const ocrLines = await runOcrOnCanvas(canvas);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const children: any[] = [];

  if (ocrLines.length > 0 && ocrLines.join("").trim().length >= 10) {
    for (const line of ocrLines) {
      children.push(
        new Paragraph({
          spacing: { after: 100, line: 264 },
          children: [
            new TextRun({
              text: line,
              size: 22,
              color: "000000",
              font: "Calibri",
            }),
          ],
        })
      );
    }
  } else {
    const jpgBuffer = await jpgBlob.arrayBuffer();
    const maxW = 620;
    const maxH = 880;
    const ratio = origWidth / origHeight;
    let drawW = Math.min(origWidth, maxW);
    let drawH = Math.round(drawW / ratio);
    if (drawH > maxH) {
      drawH = maxH;
      drawW = Math.round(drawH * ratio);
    }

    children.push(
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
      })
    );
  }

  const doc = new Document({
    creator: "Comperter Pro",
    sections: [{ children }],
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
