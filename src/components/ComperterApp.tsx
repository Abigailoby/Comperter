"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  Moon,
  RefreshCw,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  calculateSavings,
  CompressionMode,
  DOCX_MIME,
  formatBytes,
  generateTargetFilename,
  OutputFormat,
  processImage,
} from "@/lib/converter";
import {
  compressPdfToPdf,
  extractPdfPagesAsLosslessImages,
  isPdfFile,
  PdfDpiOption,
} from "@/lib/pdf-helper";
import { convertImageToWord, convertPdfToWord } from "@/lib/pdf-to-word";
import { Lang, translations } from "@/lib/i18n";
import {
  addHistoryEntry,
  clearAllHistory,
  deleteHistoryEntry,
  getAllHistory,
  HistoryEntry,
} from "@/lib/history";
import { CompareModal, FileItem } from "@/components/CompareModal";
import { FlagIcon } from "@/components/FlagIcon";
import { HistoryModal } from "@/components/HistoryModal";

export function ComperterApp() {
  const [lang, setLang] = useState<Lang>("id");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [files, setFiles] = useState<FileItem[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [prepareMessage, setPrepareMessage] = useState<string>("");
  const [toast, setToast] = useState<{ text: string; type: "info" | "success" } | null>(null);
  const [isZipping, setIsZipping] = useState(false);
  const [activeModalId, setActiveModalId] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [historyItems, setHistoryItems] = useState<HistoryEntry[]>([]);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  // Settings State
  const [mode, setMode] = useState<CompressionMode>("quality");
  const [quality, setQuality] = useState<number>(85);
  const [targetSizeVal, setTargetSizeVal] = useState<number>(200);
  const [targetSizeUnit, setTargetSizeUnit] = useState<"KB" | "MB">("KB");
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("image/jpeg");
  const [pdfDpi, setPdfDpi] = useState<PdfDpiOption>(300);

  // Resize State
  const [resizeEnabled, setResizeEnabled] = useState(false);
  const [scale, setScale] = useState<number | null>(1);
  const [customWidth, setCustomWidth] = useState<string>("");
  const [customHeight, setCustomHeight] = useState<string>("");
  const [lockAspectRatio, setLockAspectRatio] = useState(true);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const filesRef = useRef<FileItem[]>([]);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  filesRef.current = files;

  const dict = translations[lang];

  const showToast = useCallback((text: string, type: "info" | "success" = "info") => {
    setToast({ text, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 3500);
  }, []);

  // Initialize theme & language
  useEffect(() => {
    const savedLang = localStorage.getItem("comperter_lang") as Lang | null;
    if (savedLang === "id" || savedLang === "en") {
      setLang(savedLang);
    }

    const savedTheme = localStorage.getItem("comperter_theme") as "light" | "dark" | null;
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const initialTheme = savedTheme || (prefersDark ? "dark" : "light");
    setTheme(initialTheme);
    document.documentElement.classList.toggle("dark", initialTheme === "dark");

    void getAllHistory().then((items) => setHistoryItems(items));
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.setItem("comperter_theme", next);
    document.documentElement.classList.toggle("dark", next === "dark");
  };

  const toggleLanguage = () => {
    const next: Lang = lang === "id" ? "en" : "id";
    setLang(next);
    localStorage.setItem("comperter_lang", next);
  };

  const getTargetSizeBytes = useCallback(() => {
    const val = Number(targetSizeVal) || 200;
    return targetSizeUnit === "MB" ? val * 1024 * 1024 : val * 1024;
  }, [targetSizeVal, targetSizeUnit]);

  const currentOptions = useMemo(
    () => ({
      format: outputFormat,
      mode,
      quality: quality / 100,
      targetSizeBytes: getTargetSizeBytes(),
      resize: resizeEnabled,
      scale,
      customWidth: customWidth ? parseInt(customWidth, 10) : null,
      customHeight: customHeight ? parseInt(customHeight, 10) : null,
      lockAspectRatio,
    }),
    [
      outputFormat,
      mode,
      quality,
      getTargetSizeBytes,
      resizeEnabled,
      scale,
      customWidth,
      customHeight,
      lockAspectRatio,
    ]
  );

  const scrollToResults = useCallback(() => {
    setTimeout(() => {
      resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 100);
  }, []);

  const saveToHistory = useCallback(
    async (origName: string, origSize: number, res: NonNullable<FileItem["result"]>) => {
      const entry: HistoryEntry = {
        id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        origName,
        outputName: generateTargetFilename(origName, res.mimeType),
        origSize,
        compressedSize: res.compressedSize,
        savingsPercent: res.savings.percent,
        mimeType: res.mimeType,
        createdAt: Date.now(),
        blob: res.blob,
      };
      await addHistoryEntry(entry);
      const updated = await getAllHistory();
      setHistoryItems(updated);
    },
    []
  );

  const processItems = useCallback(
    async (itemsToProcess: FileItem[], opts = currentOptions) => {
      if (itemsToProcess.length === 0) return;

      for (const item of itemsToProcess) {
        setFiles((prev) =>
          prev.map((f) => (f.id === item.id ? { ...f, status: "processing", error: null } : f))
        );

        try {
          if (item.isPdfDocument) {
            const pdfOut =
              opts.format === DOCX_MIME
                ? await convertPdfToWord(item.file, pdfDpi, (cur, total, detail) => {
                    const suffix = detail ? ` • ${detail}` : "";
                    setPrepareMessage(
                      lang === "id"
                        ? `Mengonversi PDF ke Word (${item.name}): halaman ${cur}/${total}${suffix}`
                        : `Converting PDF to Word (${item.name}): page ${cur}/${total}${suffix}`
                    );
                  })
                : await compressPdfToPdf(item.file, opts, pdfDpi, (cur, total) => {
                    setPrepareMessage(
                      lang === "id"
                        ? `Mengompres PDF (${item.name}): halaman ${cur}/${total}...`
                        : `Compressing PDF (${item.name}): page ${cur}/${total}...`
                    );
                  });
            setFiles((prev) =>
              prev.map((f) => {
                if (f.id !== item.id) return f;
                if (f.origUrl) URL.revokeObjectURL(f.origUrl);
                if (f.result?.url) URL.revokeObjectURL(f.result.url);
                if (f.result?.previewUrl && f.result.previewUrl !== f.result.url) {
                  URL.revokeObjectURL(f.result.previewUrl);
                }
                return {
                  ...f,
                  origUrl: pdfOut.origPreviewUrl,
                  status: "done",
                  result: pdfOut.result,
                  error: null,
                };
              })
            );
            void saveToHistory(item.name, item.origSize, pdfOut.result);
          } else {
            const result =
              opts.format === DOCX_MIME
                ? await convertImageToWord(item.file, opts)
                : await processImage(item.file, opts);
            setFiles((prev) =>
              prev.map((f) => {
                if (f.id !== item.id) return f;
                if (f.result?.url) URL.revokeObjectURL(f.result.url);
                if (f.result?.previewUrl && f.result.previewUrl !== f.result.url) {
                  URL.revokeObjectURL(f.result.previewUrl);
                }
                return { ...f, status: "done", result, error: null };
              })
            );
            void saveToHistory(item.name, item.origSize, result);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Gagal memproses gambar";
          setFiles((prev) =>
            prev.map((f) => (f.id !== item.id ? f : { ...f, status: "error", error: msg }))
          );
        }
      }

      setPrepareMessage("");
      showToast(translations[lang].toast_done, "success");
    },
    [currentOptions, lang, pdfDpi, saveToHistory, showToast]
  );

  const addFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      setIsPreparing(true);
      setPrepareMessage(dict.drop_loading);

      const newItems: FileItem[] = [];

      for (const file of incoming) {
        if (isPdfFile(file)) {
          if (outputFormat === "application/pdf" || outputFormat === DOCX_MIME) {
            newItems.push({
              id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
              file,
              origUrl: "",
              origSize: file.size,
              name: file.name,
              isFromPdf: true,
              isPdfDocument: true,
              pdfDpi,
              status: "pending",
              result: null,
              error: null,
            });
          } else {
            try {
              setPrepareMessage(
                lang === "id"
                  ? `Merender PDF (${file.name}) pada ${pdfDpi} DPI...`
                  : `Rendering PDF (${file.name}) at ${pdfDpi} DPI...`
              );
              const extractedPages = await extractPdfPagesAsLosslessImages(
                file,
                pdfDpi,
                (cur, total) => {
                  setPrepareMessage(
                    lang === "id"
                      ? `Merender PDF ${file.name}: halaman ${cur}/${total} (${pdfDpi} DPI)...`
                      : `Rendering PDF ${file.name}: page ${cur}/${total} (${pdfDpi} DPI)...`
                  );
                }
              );

              const groupId = `pdfgrp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
              for (const pageItem of extractedPages) {
                newItems.push({
                  id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                  file: pageItem.file,
                  origUrl: URL.createObjectURL(pageItem.file),
                  origSize: pageItem.file.size,
                  name: pageItem.file.name,
                  isFromPdf: true,
                  sourcePdfFile: file,
                  sourcePdfGroupId: groupId,
                  pdfDpi: pageItem.dpi,
                  status: "pending",
                  result: null,
                  error: null,
                });
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : "Gagal membaca PDF";
              alert(`Gagal membaca PDF (${file.name}): ${msg}`);
            }
          }
        } else if (
          file.type.startsWith("image/") ||
          /\.(jpe?g|png|webp|bmp|gif|tiff|svg)$/i.test(file.name)
        ) {
          newItems.push({
            id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            file,
            origUrl: URL.createObjectURL(file),
            origSize: file.size,
            name: file.name,
            status: "pending",
            result: null,
            error: null,
          });
        }
      }

      setIsPreparing(false);
      setPrepareMessage("");

      if (newItems.length > 0) {
        setFiles((prev) => [...prev, ...newItems]);
        showToast(`${newItems.length} ${dict.toast_added}`, "info");
        scrollToResults();
        void processItems(newItems);
      }
    },
    [dict.drop_loading, dict.toast_added, lang, outputFormat, pdfDpi, processItems, scrollToResults, showToast]
  );

  // Clipboard paste (Ctrl+V)
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      const pastedFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.includes("image")) {
          const blob = items[i].getAsFile();
          if (blob) {
            pastedFiles.push(
              new File([blob], `clipboard_${Date.now()}.png`, { type: blob.type })
            );
          }
        }
      }
      if (pastedFiles.length > 0) {
        showToast(translations[lang].toast_clipboard, "info");
        void addFiles(pastedFiles);
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [addFiles, lang, showToast]);

  // Cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      filesRef.current.forEach((f) => {
        if (f.origUrl) URL.revokeObjectURL(f.origUrl);
        if (f.result?.url) URL.revokeObjectURL(f.result.url);
        if (f.result?.previewUrl && f.result.previewUrl !== f.result.url) {
          URL.revokeObjectURL(f.result.previewUrl);
        }
      });
    };
  }, []);

  const reprocessAll = () => {
    if (files.length === 0) return;

    const wantsWholePdfDoc =
      outputFormat === "application/pdf" || outputFormat === DOCX_MIME;

    let nextFiles = files;
    if (wantsWholePdfDoc && files.some((f) => f.sourcePdfFile && !f.isPdfDocument)) {
      const seenGroups = new Set<string>();
      const collapsed: FileItem[] = [];
      for (const f of files) {
        if (f.sourcePdfFile && f.sourcePdfGroupId) {
          if (seenGroups.has(f.sourcePdfGroupId)) continue;
          seenGroups.add(f.sourcePdfGroupId);
          collapsed.push({
            id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            file: f.sourcePdfFile,
            origUrl: "",
            origSize: f.sourcePdfFile.size,
            name: f.sourcePdfFile.name,
            isFromPdf: true,
            isPdfDocument: true,
            pdfDpi,
            status: "pending",
            result: null,
            error: null,
          });
        } else {
          collapsed.push(f);
        }
      }
      nextFiles = collapsed;
      setFiles(collapsed);
    }

    scrollToResults();
    void processItems(nextFiles, currentOptions);
  };

  const removeFile = (id: string) => {
    setFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target) {
        if (target.origUrl) URL.revokeObjectURL(target.origUrl);
        if (target.result?.url) URL.revokeObjectURL(target.result.url);
        if (target.result?.previewUrl && target.result.previewUrl !== target.result.url) {
          URL.revokeObjectURL(target.result.previewUrl);
        }
      }
      return prev.filter((f) => f.id !== id);
    });
  };

  const clearAllFiles = () => {
    files.forEach((f) => {
      if (f.origUrl) URL.revokeObjectURL(f.origUrl);
      if (f.result?.url) URL.revokeObjectURL(f.result.url);
      if (f.result?.previewUrl && f.result.previewUrl !== f.result.url) {
        URL.revokeObjectURL(f.result.previewUrl);
      }
    });
    setFiles([]);
  };

  const downloadSingle = (item: FileItem) => {
    if (!item.result) return;
    const targetName = generateTargetFilename(item.name, item.result.mimeType);
    const a = document.createElement("a");
    a.href = item.result.url;
    a.download = targetName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const downloadHistoryEntry = (entry: HistoryEntry) => {
    const url = URL.createObjectURL(entry.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = entry.outputName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDeleteHistory = async (id: string) => {
    await deleteHistoryEntry(id);
    setHistoryItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearHistory = async () => {
    await clearAllHistory();
    setHistoryItems([]);
  };

  const downloadAllZip = async () => {
    const doneItems = files.filter((f) => f.status === "done" && f.result);
    if (doneItems.length === 0) return;

    setIsZipping(true);
    try {
      const zip = new JSZip();
      for (const item of doneItems) {
        if (!item.result) continue;
        const targetName = generateTargetFilename(item.name, item.result.mimeType);
        zip.file(targetName, item.result.blob);
      }
      const zipBlob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `comperter_results_${Date.now()}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      alert("Gagal membuat file ZIP: " + (err instanceof Error ? err.message : "Unknown error"));
    } finally {
      setIsZipping(false);
    }
  };

  const processingStats = useMemo(() => {
    const total = files.length;
    const completed = files.filter((f) => f.status === "done" || f.status === "error").length;
    const isBusy = isPreparing || files.some((f) => f.status === "processing" || f.status === "pending");
    const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, completed, isBusy, percent };
  }, [files, isPreparing]);

  const totalSavings = useMemo(() => {
    let orig = 0;
    let comp = 0;
    files.forEach((f) => {
      if (f.status === "done" && f.result) {
        orig += f.origSize;
        comp += f.result.compressedSize;
      }
    });
    if (orig === 0) return "0 KB";
    const s = calculateSavings(orig, comp);
    return `${s.savedBytesFormatted} (-${s.percent}%)`;
  }, [files]);

  const activeModalItem = useMemo(
    () => files.find((f) => f.id === activeModalId) || null,
    [files, activeModalId]
  );

  return (
    <>
      {/* Subtle Ambient Background */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden -z-10">
        <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[650px] h-[300px] bg-gradient-to-tr from-blue-500/10 via-indigo-500/10 to-purple-500/10 blur-3xl rounded-full" />
      </div>

      {/* Minimal Header */}
      <header className="sticky top-0 z-40 backdrop-blur-md bg-white/85 dark:bg-slate-900/85 border-b border-slate-200/70 dark:border-slate-800/70">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-sm">
              <ImageIcon className="w-4 h-4" />
            </div>
            <span className="font-display font-bold text-lg tracking-tight text-slate-900 dark:text-white">
              Comperter
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 text-[11px] font-medium">
              <Lock className="w-3 h-3" />
              {dict.badge_privacy}
            </span>

            <button
              type="button"
              onClick={() => setIsHistoryOpen(true)}
              className="cursor-pointer px-2.5 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-1.5 text-xs font-semibold"
              title={dict.history_title}
            >
              <Clock className="w-4 h-4" />
              <span className="hidden sm:inline">{dict.btn_history}</span>
              {historyItems.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300">
                  {historyItems.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={toggleLanguage}
              className="cursor-pointer px-2.5 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-1.5 text-xs font-semibold"
              title="Ganti Bahasa / Change Language"
            >
              <FlagIcon lang={lang} />
              <span>{lang === "id" ? "ID" : "EN"}</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="cursor-pointer p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              title="Ganti Tema"
              aria-label="Toggle Theme"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-grow max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-5">
        {/* Clean Hero */}
        <div className="text-center space-y-1.5">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            {dict.hero_title_1}{" "}
            <span className="bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent">
              {dict.hero_title_2}
            </span>
          </h1>
          <p className="text-slate-500 dark:text-slate-400 text-xs sm:text-sm max-w-xl mx-auto">
            {dict.hero_desc}
          </p>
        </div>

        {/* Clean Dropzone with Active Loading Overlay */}
        <div
          onDragEnter={(e) => {
            e.preventDefault();
            setIsDraggingOver(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingOver(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDraggingOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingOver(false);
            if (e.dataTransfer?.files) {
              void addFiles(e.dataTransfer.files);
            }
          }}
          className={`relative cursor-pointer border-2 border-dashed rounded-2xl p-6 sm:p-8 text-center transition-all duration-200 ${
            isDraggingOver
              ? "border-blue-600 bg-blue-500/10 scale-[1.01]"
              : "border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-400 bg-white dark:bg-slate-900/70"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.pdf"
            disabled={isPreparing}
            onChange={(e) => {
              if (e.target.files) {
                void addFiles(e.target.files);
                e.target.value = "";
              }
            }}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 disabled:cursor-wait"
          />

          {isPreparing ? (
            <div className="flex flex-col items-center justify-center py-2 space-y-2.5 pointer-events-none">
              <Loader2 className="w-9 h-9 text-blue-600 animate-spin" />
              <p className="text-sm font-semibold text-blue-700 dark:text-blue-300">
                {prepareMessage || dict.drop_loading}
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center space-y-2.5 pointer-events-none">
              <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-slate-800 flex items-center justify-center text-blue-600 dark:text-blue-400">
                <Upload className="w-6 h-6" />
              </div>
              <div>
                <p className="text-sm sm:text-base font-semibold text-slate-800 dark:text-slate-200">
                  <span className="text-blue-600 dark:text-blue-400 underline underline-offset-4">
                    {dict.drop_cta}
                  </span>{" "}
                  <span className="font-normal text-slate-500 dark:text-slate-400">
                    {dict.drop_cta_suffix}
                  </span>
                </p>
                <p className="text-xs text-slate-400 mt-1">{dict.drop_support}</p>
              </div>
            </div>
          )}
        </div>

        {/* Compact Settings Toolbar */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            {/* Format Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 mr-1">
                {dict.label_output_format}:
              </span>
              {(
                [
                  { value: "image/jpeg", label: "JPEG" },
                  { value: "image/jpg", label: "JPG" },
                  { value: "image/webp", label: "WEBP" },
                  { value: "image/png", label: "PNG" },
                  { value: "application/pdf", label: "PDF" },
                  { value: DOCX_MIME, label: "Word (.docx)" },
                ] as const
              ).map((fmt) => {
                const active = outputFormat === fmt.value;
                return (
                  <button
                    key={fmt.value}
                    type="button"
                    onClick={() => setOutputFormat(fmt.value)}
                    className={`cursor-pointer px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                      active
                        ? "bg-blue-600 text-white shadow-sm"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    {fmt.label}
                  </button>
                );
              })}
            </div>

            {/* Mode Switch + Controls */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setMode("quality")}
                  className={`cursor-pointer px-2.5 py-1 rounded-md text-xs font-semibold transition ${
                    mode === "quality"
                      ? "bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-300 shadow-sm"
                      : "text-slate-500 dark:text-slate-400 hover:text-slate-800"
                  }`}
                >
                  {dict.mode_quality}
                </button>
                <button
                  type="button"
                  onClick={() => setMode("target_size")}
                  className={`cursor-pointer px-2.5 py-1 rounded-md text-xs font-semibold transition ${
                    mode === "target_size"
                      ? "bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-300 shadow-sm"
                      : "text-slate-500 dark:text-slate-400 hover:text-slate-800"
                  }`}
                >
                  {dict.mode_target_size}
                </button>
              </div>

              {mode === "quality" ? (
                <div className="flex items-center gap-2.5 min-w-[180px]">
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={1}
                    value={quality}
                    onChange={(e) => setQuality(parseInt(e.target.value, 10))}
                    className="cursor-pointer w-28 sm:w-36 h-2 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none accent-blue-600"
                    aria-label="Quality"
                  />
                  <span className="text-xs font-bold text-blue-600 dark:text-blue-400 w-9 text-right">
                    {quality}%
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={10}
                    max={10000}
                    value={targetSizeVal}
                    onChange={(e) => setTargetSizeVal(parseFloat(e.target.value) || 200)}
                    className="w-20 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold"
                  />
                  <select
                    value={targetSizeUnit}
                    onChange={(e) => setTargetSizeUnit(e.target.value as "KB" | "MB")}
                    className="cursor-pointer px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
                  >
                    <option value="KB">KB</option>
                    <option value="MB">MB</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setTargetSizeVal(200);
                      setTargetSizeUnit("KB");
                    }}
                    className="cursor-pointer px-2 py-1 rounded-lg text-[11px] font-semibold bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 hover:bg-blue-100"
                  >
                    200 KB (CPNS)
                  </button>
                </div>
              )}

              {/* Toggle Advanced */}
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className={`cursor-pointer px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition ${
                  showAdvanced
                    ? "border-blue-500 bg-blue-50/60 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400"
                    : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{dict.label_advanced}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${showAdvanced ? "rotate-180" : ""}`}
                />
              </button>

              {files.length > 0 && (
                <button
                  type="button"
                  onClick={reprocessAll}
                  disabled={processingStats.isBusy}
                  className="cursor-pointer disabled:cursor-not-allowed px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${processingStats.isBusy ? "animate-spin" : ""}`}
                  />
                  <span>{dict.btn_reapply}</span>
                </button>
              )}
            </div>
          </div>

          {/* Collapsible Advanced Panel (PDF DPI + Resize) */}
          {showAdvanced && (
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* PDF DPI */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-amber-500" />
                    {dict.label_pdf_dpi}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([150, 300, 450] as const).map((dpi) => (
                    <button
                      key={dpi}
                      type="button"
                      onClick={() => setPdfDpi(dpi)}
                      className={`cursor-pointer py-1.5 px-2 rounded-lg text-xs font-semibold border transition ${
                        pdfDpi === dpi
                          ? "border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300"
                          : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300"
                      }`}
                    >
                      {dpi} DPI {dpi === 300 ? "★" : ""}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-400">{dict.pdf_dpi_hint}</p>
              </div>

              {/* Resize */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    {dict.label_resize}
                  </span>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resizeEnabled}
                      onChange={(e) => setResizeEnabled(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-8 h-4 bg-slate-300 rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-blue-600" />
                  </label>
                </div>

                <div
                  className={`space-y-2 ${
                    resizeEnabled ? "opacity-100" : "opacity-45 pointer-events-none"
                  }`}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      placeholder={dict.label_width}
                      value={customWidth}
                      onChange={(e) => {
                        setCustomWidth(e.target.value);
                        setScale(null);
                      }}
                      className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <input
                      type="number"
                      placeholder={dict.label_height}
                      value={customHeight}
                      onChange={(e) => {
                        setCustomHeight(e.target.value);
                        setScale(null);
                      }}
                      className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex gap-1">
                      {[
                        { label: "2x3", w: "236", h: "354" },
                        { label: "3x4", w: "354", h: "472" },
                        { label: "4x6", w: "472", h: "709" },
                        { label: "50%", scaleVal: 0.5 },
                      ].map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => {
                            if ("scaleVal" in p && p.scaleVal) {
                              setScale(p.scaleVal);
                              setCustomWidth("");
                              setCustomHeight("");
                            } else if ("w" in p && p.w && p.h) {
                              setCustomWidth(p.w);
                              setCustomHeight(p.h);
                              setScale(null);
                            }
                          }}
                          className="cursor-pointer px-2 py-0.5 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-500"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={lockAspectRatio}
                        onChange={(e) => setLockAspectRatio(e.target.checked)}
                        className="cursor-pointer w-3 h-3 accent-blue-600"
                      />
                      {dict.label_lock_ratio}
                    </label>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Live Processing Progress Banner */}
        {processingStats.isBusy && (
          <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-blue-800 dark:text-blue-200">
              <div className="flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
                <span>
                  {prepareMessage ||
                    (lang === "id"
                      ? `Memproses ${processingStats.completed} dari ${processingStats.total} file...`
                      : `Processing ${processingStats.completed} of ${processingStats.total} files...`)}
                </span>
              </div>
              <span className="font-mono">{processingStats.percent}%</span>
            </div>
            <div className="w-full h-1.5 bg-blue-200/70 dark:bg-blue-900 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-600 transition-all duration-300 rounded-full"
                style={{ width: `${Math.max(8, processingStats.percent)}%` }}
              />
            </div>
          </div>
        )}

        {/* Results Gallery */}
        {files.length > 0 && (
          <section ref={resultsRef} className="space-y-3 scroll-mt-20">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3">
              <div className="flex items-center gap-3">
                <h2 className="font-display font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                  <span>{dict.results_title}</span>
                  <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300">
                    {files.length}
                  </span>
                </h2>
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  {totalSavings}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={clearAllFiles}
                  className="cursor-pointer px-3 py-1.5 text-xs font-semibold rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{dict.btn_clear_all}</span>
                </button>

                <button
                  type="button"
                  onClick={downloadAllZip}
                  disabled={isZipping || processingStats.isBusy}
                  className="cursor-pointer disabled:cursor-not-allowed px-3.5 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isZipping ? "ZIP..." : dict.btn_download_zip}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {files.map((item) => {
                const isDone = item.status === "done" && item.result;
                const isProcessing = item.status === "processing";
                const isPending = item.status === "pending";
                const isError = item.status === "error";
                const previewSrc =
                  isDone && item.result
                    ? item.result.previewUrl || item.result.url
                    : item.origUrl;

                return (
                  <div
                    key={item.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 flex flex-col justify-between shadow-sm hover:shadow-md transition"
                  >
                    <div className="flex gap-3">
                      <div className="relative w-16 h-16 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 flex-shrink-0 checker-pattern flex items-center justify-center border border-slate-200 dark:border-slate-700">
                        {previewSrc ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={previewSrc}
                            alt={item.name}
                            className={`w-full h-full object-contain ${
                              isProcessing || isPending ? "opacity-40" : ""
                            }`}
                          />
                        ) : (
                          <FileText className="w-6 h-6 text-amber-500" />
                        )}
                        {(isProcessing || isPending) && (
                          <div className="absolute inset-0 flex items-center justify-center bg-white/50 dark:bg-slate-900/50">
                            <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0 flex flex-col justify-center">
                        <div className="flex items-center justify-between gap-1">
                          <h3
                            className="font-semibold text-xs text-slate-800 dark:text-slate-200 truncate"
                            title={item.name}
                          >
                            {item.name}
                          </h3>
                          <button
                            type="button"
                            onClick={() => removeFile(item.id)}
                            className="cursor-pointer text-slate-400 hover:text-rose-500 p-0.5 rounded transition"
                            title="Hapus"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                          {formatBytes(item.origSize)}
                          {isDone && item.result && (
                            <> → {formatBytes(item.result.compressedSize)}</>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 mt-1.5">
                          {isDone && item.result ? (
                            <>
                              {item.result.mimeType === DOCX_MIME ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300">
                                  DOCX
                                </span>
                              ) : item.result.savings.isSmaller ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                                  -{item.result.savings.percent}% {dict.card_badge_saved}
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                                  {dict.card_badge_larger}
                                </span>
                              )}
                              {item.result.pageCount && item.result.pageCount > 1 && (
                                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                  {item.result.pageCount} hal
                                </span>
                              )}
                            </>
                          ) : isProcessing ? (
                            <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                              {dict.card_processing}
                            </span>
                          ) : isPending ? (
                            <span className="text-[11px] text-slate-400">{dict.card_waiting}</span>
                          ) : isError ? (
                            <span className="text-[11px] font-medium text-rose-500">
                              {dict.card_error}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-2.5 mt-2.5 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        disabled={!isDone}
                        onClick={() => setActiveModalId(item.id)}
                        className="cursor-pointer disabled:cursor-not-allowed flex-1 py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 transition flex items-center justify-center gap-1 disabled:opacity-40"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-blue-500" />
                        <span>{dict.card_btn_compare}</span>
                      </button>

                      <button
                        type="button"
                        disabled={!isDone}
                        onClick={() => downloadSingle(item)}
                        className="cursor-pointer disabled:cursor-not-allowed flex-1 py-1.5 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition flex items-center justify-center gap-1 disabled:opacity-40"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{dict.card_btn_download}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Compact Collapsible FAQ */}
        <details className="group bg-white/70 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-800 rounded-2xl px-5 py-3.5">
          <summary className="cursor-pointer font-semibold text-xs sm:text-sm text-slate-700 dark:text-slate-300 list-none flex items-center justify-between">
            <span>{dict.faq_title}</span>
            <ChevronDown className="w-4 h-4 text-slate-400 group-open:rotate-180 transition-transform" />
          </summary>
          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs text-slate-500 dark:text-slate-400">
            <p>
              <strong>PDF Tajam:</strong> Halaman PDF dirender pada 300 DPI (bisa dinaikkan ke 450
              DPI di <em>Opsi Lanjutan</em>) sebelum dikompresi agar teks tidak buram.
            </p>
            <p>
              <strong>Syarat CPNS / Portal (&lt;200 KB):</strong> Pilih mode{" "}
              <em>Target Ukuran</em> lalu klik tombol <strong>200 KB (CPNS)</strong>.
            </p>
          </div>
        </details>
      </main>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold shadow-xl border border-slate-700 animate-fade-in">
          {toast.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          ) : (
            <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
          )}
          <span>{toast.text}</span>
          {files.length > 0 && (
            <button
              type="button"
              onClick={scrollToResults}
              className="cursor-pointer ml-1 px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-[11px]"
            >
              Lihat
            </button>
          )}
        </div>
      )}

      {/* Compare Modal */}
      <CompareModal
        item={activeModalItem}
        lang={lang}
        onClose={() => setActiveModalId(null)}
        onDownload={downloadSingle}
      />

      {/* History Modal */}
      <HistoryModal
        isOpen={isHistoryOpen}
        items={historyItems}
        lang={lang}
        onClose={() => setIsHistoryOpen(false)}
        onDownload={downloadHistoryEntry}
        onDelete={handleDeleteHistory}
        onClearAll={handleClearHistory}
      />

      {/* Minimal Footer */}
      <footer className="mt-auto border-t border-slate-200/70 dark:border-slate-800/70 py-4 text-center text-xs text-slate-400">
        <div className="max-w-5xl mx-auto px-4">{dict.footer_tagline}</div>
      </footer>
    </>
  );
}
