"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  CheckCircle2,
  Download,
  FileText,
  Image as ImageIcon,
  Lock,
  Maximize2,
  Moon,
  RefreshCw,
  Settings,
  Sun,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  calculateSavings,
  CompressionMode,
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
import { Lang, translations } from "@/lib/i18n";
import { CompareModal, FileItem } from "@/components/CompareModal";

export function ComperterApp() {
  const [lang, setLang] = useState<Lang>("id");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [files, setFiles] = useState<FileItem[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isZipping, setIsZipping] = useState(false);
  const [activeModalId, setActiveModalId] = useState<string | null>(null);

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
  const filesRef = useRef<FileItem[]>([]);
  filesRef.current = files;

  const dict = translations[lang];

  // Initialize theme & language from localStorage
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

  const processItems = useCallback(
    async (itemsToProcess: FileItem[], opts = currentOptions) => {
      if (itemsToProcess.length === 0) return;

      setStatusMessage(
        lang === "id"
          ? `Memproses ${itemsToProcess.length} file...`
          : `Processing ${itemsToProcess.length} files...`
      );

      for (const item of itemsToProcess) {
        setFiles((prev) =>
          prev.map((f) => (f.id === item.id ? { ...f, status: "processing", error: null } : f))
        );

        try {
          if (item.isPdfDocument) {
            const pdfOut = await compressPdfToPdf(
              item.file,
              opts,
              pdfDpi,
              (cur, total) => {
                setStatusMessage(
                  lang === "id"
                    ? `Mengompres PDF ${item.name}: halaman ${cur}/${total}...`
                    : `Compressing PDF ${item.name}: page ${cur}/${total}...`
                );
              }
            );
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
          } else {
            const result = await processImage(item.file, opts);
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
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Gagal memproses gambar";
          setFiles((prev) =>
            prev.map((f) => (f.id === item.id ? { ...f, status: "error", error: msg } : f))
          );
        }
      }

      setStatusMessage(null);
    },
    [currentOptions, lang, pdfDpi]
  );

  const addFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      const newItems: FileItem[] = [];

      for (const file of incoming) {
        if (isPdfFile(file)) {
          if (outputFormat === "application/pdf") {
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
              setStatusMessage(
                lang === "id"
                  ? `Merender PDF (${file.name}) pada ${pdfDpi} DPI...`
                  : `Rendering PDF (${file.name}) at ${pdfDpi} DPI...`
              );
              const extractedPages = await extractPdfPagesAsLosslessImages(
                file,
                pdfDpi,
                (cur, total) => {
                  setStatusMessage(
                    lang === "id"
                      ? `Merender PDF ${file.name}: halaman ${cur}/${total} (${pdfDpi} DPI)...`
                      : `Rendering PDF ${file.name}: page ${cur}/${total} (${pdfDpi} DPI)...`
                  );
                }
              );

              for (const pageItem of extractedPages) {
                newItems.push({
                  id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                  file: pageItem.file,
                  origUrl: URL.createObjectURL(pageItem.file),
                  origSize: pageItem.file.size,
                  name: pageItem.file.name,
                  isFromPdf: true,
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

      setStatusMessage(null);

      if (newItems.length > 0) {
        setFiles((prev) => [...prev, ...newItems]);
        void processItems(newItems);
      }
    },
    [lang, outputFormat, pdfDpi, processItems]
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
        void addFiles(pastedFiles);
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [addFiles]);

  // Cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      filesRef.current.forEach((f) => {
        if (f.origUrl) URL.revokeObjectURL(f.origUrl);
        if (f.result?.url) URL.revokeObjectURL(f.result.url);
      });
    };
  }, []);

  const reprocessAll = () => {
    if (files.length === 0) return;
    void processItems(files, currentOptions);
  };

  const removeFile = (id: string) => {
    setFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target) {
        if (target.origUrl) URL.revokeObjectURL(target.origUrl);
        if (target.result?.url) URL.revokeObjectURL(target.result.url);
      }
      return prev.filter((f) => f.id !== id);
    });
  };

  const clearAllFiles = () => {
    files.forEach((f) => {
      if (f.origUrl) URL.revokeObjectURL(f.origUrl);
      if (f.result?.url) URL.revokeObjectURL(f.result.url);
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

  const totalSavings = useMemo(() => {
    let orig = 0;
    let comp = 0;
    files.forEach((f) => {
      if (f.status === "done" && f.result) {
        orig += f.origSize;
        comp += f.result.compressedSize;
      }
    });
    if (orig === 0) return "0 KB (0%)";
    const s = calculateSavings(orig, comp);
    return `${s.savedBytesFormatted} (-${s.percent}%)`;
  }, [files]);

  const activeModalItem = useMemo(
    () => files.find((f) => f.id === activeModalId) || null,
    [files, activeModalId]
  );

  const qualityDesc =
    quality >= 90
      ? dict.quality_desc_max
      : quality >= 75
        ? dict.quality_desc_balanced
        : quality >= 55
          ? dict.quality_desc_compact
          : dict.quality_desc_small;

  return (
    <>
      {/* Background Glow Accents */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden -z-10">
        <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[700px] h-[350px] bg-gradient-to-tr from-blue-500/15 via-indigo-500/15 to-purple-500/15 blur-3xl rounded-full" />
        <div className="absolute top-1/2 -left-40 w-96 h-96 bg-blue-500/10 blur-3xl rounded-full" />
        <div className="absolute bottom-10 -right-40 w-96 h-96 bg-purple-500/10 blur-3xl rounded-full" />
      </div>

      {/* Header Navbar */}
      <header className="sticky top-0 z-40 backdrop-blur-md bg-white/80 dark:bg-slate-900/80 border-b border-slate-200/80 dark:border-slate-800/80 transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-purple-600 flex items-center justify-center text-white shadow-lg shadow-blue-500/25">
              <ImageIcon className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-display font-extrabold text-xl tracking-tight bg-gradient-to-r from-blue-600 to-indigo-600 dark:from-blue-400 dark:to-indigo-300 bg-clip-text text-transparent">
                  Comperter
                </span>
                <span className="text-xs px-2 py-0.5 font-semibold bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 rounded-full">
                  Pro
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium hidden sm:block">
                Image &amp; Sharp PDF to JPEG Converter
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="hidden md:flex items-center gap-1.5 px-3 py-1 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/50 rounded-full text-emerald-700 dark:text-emerald-400 text-xs font-medium">
              <Lock className="w-3.5 h-3.5" />
              <span>{dict.badge_privacy}</span>
            </div>

            <button
              type="button"
              onClick={toggleLanguage}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-1 text-xs font-semibold"
              title="Ganti Bahasa / Change Language"
            >
              <span>{lang === "id" ? "🇮🇩 ID" : "🇬🇧 EN"}</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              title="Ganti Tema"
              aria-label="Toggle Theme"
            >
              {theme === "dark" ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-grow max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        {/* Hero */}
        <div className="text-center max-w-3xl mx-auto space-y-3">
          <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            <span>{dict.hero_title_1}</span>{" "}
            <span className="bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 bg-clip-text text-transparent">
              JPEG
            </span>{" "}
            <span>{dict.hero_title_2}</span>
          </h1>
          <p className="text-slate-600 dark:text-slate-300 text-sm sm:text-base leading-relaxed">
            {dict.hero_desc}
          </p>
        </div>

        {/* Drag & Drop Zone */}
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
          className={`relative group cursor-pointer border-2 border-dashed rounded-3xl p-8 sm:p-12 text-center transition-all duration-300 backdrop-blur-sm ${
            isDraggingOver
              ? "border-blue-600 bg-blue-500/10 scale-[1.01] shadow-2xl shadow-blue-500/20"
              : "border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-400 bg-white/70 dark:bg-slate-900/60 hover:shadow-2xl hover:shadow-blue-500/10"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.pdf"
            onChange={(e) => {
              if (e.target.files) {
                void addFiles(e.target.files);
                e.target.value = "";
              }
            }}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
          />

          <div className="flex flex-col items-center justify-center space-y-4 pointer-events-none">
            <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-slate-800 dark:to-slate-700/80 flex items-center justify-center text-blue-600 dark:text-blue-400 shadow-inner group-hover:scale-110 transition-transform duration-300">
              <Upload className="w-10 h-10" />
            </div>

            <div className="space-y-1">
              <h2 className="text-lg sm:text-xl font-bold text-slate-800 dark:text-slate-200">
                <span className="text-blue-600 dark:text-blue-400 underline decoration-blue-400 underline-offset-4">
                  {dict.drop_cta}
                </span>{" "}
                <span>{dict.drop_cta_suffix}</span>
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {dict.drop_support}
              </p>
            </div>

            <div className="flex flex-wrap justify-center gap-2 pt-2">
              <span className="px-2.5 py-1 text-xs font-semibold rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800/40">
                JPG / JPEG
              </span>
              <span className="px-2.5 py-1 text-xs font-semibold rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800/40">
                PNG
              </span>
              <span className="px-2.5 py-1 text-xs font-semibold rounded-md bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-300 border border-purple-200/60 dark:border-purple-800/40">
                WEBP
              </span>
              <span className="px-2.5 py-1 text-xs font-semibold rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-300 border border-amber-200/60 dark:border-amber-800/40">
                PDF to JPEG (300–450 DPI)
              </span>
              <span className="px-2.5 py-1 text-xs font-semibold rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                BMP / GIF
              </span>
            </div>
          </div>
        </div>

        {/* Settings Control Box */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-xl shadow-slate-200/50 dark:shadow-none space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-5">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Settings className="w-5 h-5 text-blue-600" />
                <span>{dict.settings_title}</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{dict.settings_desc}</p>
            </div>

            {/* Mode Toggle Tabs */}
            <div className="flex p-1 bg-slate-100 dark:bg-slate-800 rounded-xl max-w-sm w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setMode("quality")}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition ${
                  mode === "quality"
                    ? "bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-300 shadow-sm"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
                }`}
              >
                {dict.mode_quality}
              </button>
              <button
                type="button"
                onClick={() => setMode("target_size")}
                className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition ${
                  mode === "target_size"
                    ? "bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-300 shadow-sm"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
                }`}
              >
                {dict.mode_target_size}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Column (7 cols) */}
            <div className="lg:col-span-7 space-y-5">
              {mode === "quality" ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="qualitySlider"
                      className="text-sm font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-2"
                    >
                      <span>{dict.label_quality}</span>
                      <span className="px-2 py-0.5 rounded-md bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-bold text-xs">
                        {quality}%
                      </span>
                    </label>
                    <span className="text-xs text-slate-400 font-medium">{qualityDesc}</span>
                  </div>

                  <input
                    type="range"
                    id="qualitySlider"
                    min={5}
                    max={100}
                    step={1}
                    value={quality}
                    onChange={(e) => setQuality(parseInt(e.target.value, 10))}
                    className="w-full h-2.5 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-blue-600"
                  />

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                    {[
                      { q: 95, label: "💎 Maksimal (95%)" },
                      { q: 85, label: "⚡ Tajam (85%)" },
                      { q: 65, label: "⚖️ Seimbang (65%)" },
                      { q: 40, label: "📦 Terkecil (40%)" },
                    ].map((preset) => (
                      <button
                        key={preset.q}
                        type="button"
                        onClick={() => setQuality(preset.q)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition ${
                          quality === preset.q
                            ? "border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400"
                            : "border-slate-200 dark:border-slate-700 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="targetSizeInput"
                      className="text-sm font-semibold text-slate-700 dark:text-slate-300"
                    >
                      {dict.label_target_size}
                    </label>
                    <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                      🎯 {dict.target_size_hint}
                    </span>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="number"
                      id="targetSizeInput"
                      min={10}
                      max={10000}
                      value={targetSizeVal}
                      onChange={(e) => setTargetSizeVal(parseFloat(e.target.value) || 200)}
                      className="flex-1 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-bold"
                    />
                    <select
                      value={targetSizeUnit}
                      onChange={(e) => setTargetSizeUnit(e.target.value as "KB" | "MB")}
                      className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-sm focus:outline-none"
                    >
                      <option value="KB">KB</option>
                      <option value="MB">MB</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    {[
                      { size: 50, unit: "KB" as const, label: "Max 50 KB" },
                      { size: 100, unit: "KB" as const, label: "Max 100 KB" },
                      { size: 200, unit: "KB" as const, label: "★ 200 KB (CPNS / BKN)" },
                      { size: 500, unit: "KB" as const, label: "Max 500 KB" },
                      { size: 1, unit: "MB" as const, label: "Max 1 MB" },
                    ].map((preset) => {
                      const active =
                        targetSizeVal === preset.size && targetSizeUnit === preset.unit;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setTargetSizeVal(preset.size);
                            setTargetSizeUnit(preset.unit);
                          }}
                          className={`px-2.5 py-1 text-xs rounded-lg border transition ${
                            active
                              ? "font-semibold border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400"
                              : "font-medium border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* PDF DPI Sharpness Selector */}
              <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/40 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    <span>{dict.label_pdf_dpi}</span>
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { dpi: 150 as PdfDpiOption, title: "150 DPI", sub: "Standar Cepat" },
                      { dpi: 300 as PdfDpiOption, title: "300 DPI", sub: "Tajam (Disarankan)" },
                      { dpi: 450 as PdfDpiOption, title: "450 DPI", sub: "Ultra HD Anti-Burem" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.dpi}
                      type="button"
                      onClick={() => setPdfDpi(opt.dpi)}
                      className={`p-2 rounded-xl border text-left transition ${
                        pdfDpi === opt.dpi
                          ? "border-amber-500 bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 shadow-sm ring-1 ring-amber-500/30"
                          : "border-amber-200/70 dark:border-amber-800/40 bg-white/50 dark:bg-slate-900/40 text-slate-700 dark:text-slate-300 hover:border-amber-400"
                      }`}
                    >
                      <div className="text-xs font-bold">{opt.title}</div>
                      <div className="text-[10px] opacity-80">{opt.sub}</div>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-amber-800/80 dark:text-amber-300/70">
                  {dict.pdf_dpi_hint}
                </p>
              </div>

              {/* Format Selection */}
              <div className="pt-1">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  {dict.label_output_format}
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {(
                    [
                      { value: "image/jpeg", label: "JPEG (.jpeg)" },
                      { value: "image/jpg", label: "JPG (.jpg)" },
                      { value: "image/webp", label: "WEBP" },
                      { value: "image/png", label: "PNG" },
                      { value: "application/pdf", label: "PDF (.pdf)" },
                    ] as const
                  ).map((fmt) => {
                    const checked = outputFormat === fmt.value;
                    return (
                      <label
                        key={fmt.value}
                        className={`flex items-center justify-center gap-2 p-2.5 rounded-xl cursor-pointer text-xs transition ${
                          checked
                            ? "border-2 border-blue-600 bg-blue-50/50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 font-bold"
                            : "border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-300 font-semibold"
                        }`}
                      >
                        <input
                          type="radio"
                          name="outputFormat"
                          value={fmt.value}
                          checked={checked}
                          onChange={() => setOutputFormat(fmt.value)}
                          className="accent-blue-600"
                        />
                        <span>{fmt.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right Column: Resize (5 cols) */}
            <div className="lg:col-span-5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Maximize2 className="w-4 h-4 text-indigo-500" />
                  <span className="text-sm font-bold text-slate-800 dark:text-slate-200">
                    {dict.label_resize}
                  </span>
                </div>

                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={resizeEnabled}
                    onChange={(e) => setResizeEnabled(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-slate-300 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-gray-600 peer-checked:bg-blue-600" />
                </label>
              </div>

              <div
                className={`space-y-3 transition-opacity ${
                  resizeEnabled ? "opacity-100" : "opacity-50 pointer-events-none"
                }`}
              >
                <div>
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-medium block mb-1.5">
                    {dict.label_scale}
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[1, 0.75, 0.5, 0.25].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          setScale(s);
                          setCustomWidth("");
                          setCustomHeight("");
                        }}
                        className={`py-1 px-2 text-xs font-semibold rounded-md border transition ${
                          scale === s
                            ? "bg-blue-600 text-white border-blue-600"
                            : "border-slate-300 dark:border-slate-600 hover:bg-slate-200 dark:hover:bg-slate-700"
                        }`}
                      >
                        {s * 100}%
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                      {dict.label_width}
                    </label>
                    <input
                      type="number"
                      placeholder="Auto"
                      value={customWidth}
                      onChange={(e) => {
                        setCustomWidth(e.target.value);
                        setScale(null);
                      }}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                      {dict.label_height}
                    </label>
                    <input
                      type="number"
                      placeholder="Auto"
                      value={customHeight}
                      onChange={(e) => {
                        setCustomHeight(e.target.value);
                        setScale(null);
                      }}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="lockAspectRatio"
                    checked={lockAspectRatio}
                    onChange={(e) => setLockAspectRatio(e.target.checked)}
                    className="w-3.5 h-3.5 text-blue-600 rounded border-slate-300"
                  />
                  <label
                    htmlFor="lockAspectRatio"
                    className="text-xs text-slate-600 dark:text-slate-400 cursor-pointer"
                  >
                    {dict.label_lock_ratio}
                  </label>
                </div>

                <div className="pt-1">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium block mb-1">
                    {dict.label_photo_preset}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: "2x3", w: "236", h: "354" },
                      { label: "3x4", w: "354", h: "472" },
                      { label: "4x6", w: "472", h: "709" },
                      { label: "FHD", w: "1920", h: "1080" },
                    ].map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setCustomWidth(p.w);
                          setCustomHeight(p.h);
                          setScale(null);
                        }}
                        className="px-2 py-0.5 text-[11px] font-medium rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-400"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  statusMessage ? "bg-blue-500 animate-ping" : "bg-emerald-500 animate-pulse"
                }`}
              />
              <span>{statusMessage || dict.status_ready}</span>
            </div>

            <button
              type="button"
              onClick={reprocessAll}
              disabled={files.length === 0}
              className="px-4 py-2 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white transition flex items-center gap-1.5 shadow-sm shadow-blue-500/20"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{dict.btn_reapply}</span>
            </button>
          </div>
        </div>

        {/* Processed Files Gallery */}
        {files.length > 0 && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-5 py-4">
              <div>
                <h2 className="font-display font-bold text-lg text-slate-900 dark:text-white flex items-center gap-2">
                  <span>{dict.results_title}</span>
                  <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300">
                    {files.length}
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium pt-0.5">
                  Total hemat ukuran:{" "}
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    {totalSavings}
                  </span>
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={clearAllFiles}
                  className="px-3 py-2 text-xs font-semibold rounded-xl border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{dict.btn_clear_all}</span>
                </button>

                <button
                  type="button"
                  onClick={downloadAllZip}
                  disabled={isZipping}
                  className="px-4 py-2 text-xs font-bold rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white transition flex items-center gap-1.5 shadow-md shadow-emerald-600/20 disabled:opacity-60"
                >
                  <Download className="w-4 h-4" />
                  <span>{isZipping ? "Mengemas ZIP..." : dict.btn_download_zip}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {files.map((item) => {
                const isDone = item.status === "done" && item.result;
                const isProcessing = item.status === "processing";
                const isError = item.status === "error";
                const previewSrc =
                  isDone && item.result
                    ? item.result.previewUrl || item.result.url
                    : item.origUrl;

                return (
                  <div
                    key={item.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all"
                  >
                    <div className="flex gap-3">
                      <div className="w-20 h-20 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 flex-shrink-0 checker-pattern flex items-center justify-center border border-slate-200 dark:border-slate-700">
                        {previewSrc ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={previewSrc}
                            alt={item.name}
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <FileText className="w-8 h-8 text-amber-500" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0 flex flex-col justify-center">
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <h3
                            className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-200 truncate"
                            title={item.name}
                          >
                            {item.name}
                          </h3>
                          <button
                            type="button"
                            onClick={() => removeFile(item.id)}
                            className="text-slate-400 hover:text-rose-500 p-1 rounded transition"
                            title="Hapus gambar ini"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5 mb-1.5 font-mono">
                          <span>Asli: {formatBytes(item.origSize)}</span>
                          {isDone && item.result && (
                            <>
                              <span>&bull;</span>
                              <span>
                                {item.result.width} &times; {item.result.height} px
                              </span>
                            </>
                          )}
                          {item.isFromPdf && item.pdfDpi && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 text-[10px]">
                              PDF {item.pdfDpi} DPI
                            </span>
                          )}
                          {isDone && item.result?.pageCount && item.result.pageCount > 1 && (
                            <span className="px-1.5 py-0.2 rounded bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 text-[10px]">
                              {item.result.pageCount} hal
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {isDone && item.result ? (
                            <>
                              <span className="font-bold text-slate-800 dark:text-slate-100 font-mono text-sm">
                                {formatBytes(item.result.compressedSize)}
                              </span>
                              {item.result.savings.isSmaller ? (
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                                  -{item.result.savings.percent}% {dict.card_badge_saved}
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                                  {dict.card_badge_larger}
                                </span>
                              )}
                            </>
                          ) : isProcessing ? (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-300 animate-pulse">
                              {dict.card_processing}
                            </span>
                          ) : isError ? (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-100 dark:bg-rose-900/40 text-rose-600 dark:text-rose-300">
                              {dict.card_error}
                            </span>
                          ) : (
                            <span className="text-slate-400 font-mono text-xs">...</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-3 mt-3 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        disabled={!isDone}
                        onClick={() => setActiveModalId(item.id)}
                        className="flex-1 py-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 transition flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-blue-500" />
                        <span>{dict.card_btn_compare}</span>
                      </button>

                      <button
                        type="button"
                        disabled={!isDone}
                        onClick={() => downloadSingle(item)}
                        className="flex-1 py-1.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed shadow-sm shadow-blue-500/20"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{dict.card_btn_download}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Features Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4">
          {[
            {
              icon: "⚡",
              bg: "bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400",
              title: dict.feat_1_title,
              desc: dict.feat_1_desc,
            },
            {
              icon: "🎯",
              bg: "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400",
              title: dict.feat_2_title,
              desc: dict.feat_2_desc,
            },
            {
              icon: "🔒",
              bg: "bg-purple-100 dark:bg-purple-900/40 text-purple-600 dark:text-purple-400",
              title: dict.feat_3_title,
              desc: dict.feat_3_desc,
            },
            {
              icon: "📑",
              bg: "bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400",
              title: dict.feat_4_title,
              desc: dict.feat_4_desc,
            },
          ].map((feat) => (
            <div
              key={feat.title}
              className="bg-white/60 dark:bg-slate-900/40 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 space-y-2"
            >
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center font-bold ${feat.bg}`}
              >
                {feat.icon}
              </div>
              <h2 className="font-bold text-sm text-slate-800 dark:text-slate-200">
                {feat.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {feat.desc}
              </p>
            </div>
          ))}
        </div>

        {/* FAQ */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 space-y-4">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            {dict.faq_title}
          </h2>
          <div className="space-y-3">
            <details className="group rounded-xl bg-slate-50 dark:bg-slate-800/40 p-4 border border-slate-200/60 dark:border-slate-800">
              <summary className="font-semibold text-sm text-slate-800 dark:text-slate-200 cursor-pointer list-none flex justify-between items-center">
                <span>Mengapa hasil konversi PDF di sini sangat tajam dan tidak burem?</span>
                <span className="text-slate-400 group-open:rotate-180 transition-transform">▼</span>
              </summary>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
                Comperter Pro merender setiap halaman PDF menggunakan mode cetak (print intent) pada
                resolusi tinggi <strong>300 DPI hingga 450 DPI</strong> secara lossless (PNG) terlebih
                dahulu sebelum dikompresi satu kali ke JPEG. Hal ini mencegah penurunan ketajaman
                akibat kompresi ganda.
              </p>
            </details>

            <details className="group rounded-xl bg-slate-50 dark:bg-slate-800/40 p-4 border border-slate-200/60 dark:border-slate-800">
              <summary className="font-semibold text-sm text-slate-800 dark:text-slate-200 cursor-pointer list-none flex justify-between items-center">
                <span>Bagaimana cara mengecilkan foto agar di bawah 200 KB untuk CPNS?</span>
                <span className="text-slate-400 group-open:rotate-180 transition-transform">▼</span>
              </summary>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
                Pilih tab &ldquo;Target Ukuran (KB/MB)&rdquo; di kotak pengaturan, klik preset{" "}
                <strong>&ldquo;★ 200 KB (CPNS / BKN)&rdquo;</strong>, lalu unggah foto Anda. Sistem
                otomatis mengalkulasi kualitas optimal agar ukuran file tepat di bawah 200 KB.
              </p>
            </details>

            <details className="group rounded-xl bg-slate-50 dark:bg-slate-800/40 p-4 border border-slate-200/60 dark:border-slate-800">
              <summary className="font-semibold text-sm text-slate-800 dark:text-slate-200 cursor-pointer list-none flex justify-between items-center">
                <span>Apakah foto dan PDF saya aman dan tidak bocor?</span>
                <span className="text-slate-400 group-open:rotate-180 transition-transform">▼</span>
              </summary>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
                100% aman! Seluruh pemrosesan dilakukan di perangkat Anda sendiri melalui HTML5 Canvas
                dan Web Worker lokal—tidak ada berkas yang dikirim ke server mana pun.
              </p>
            </details>
          </div>
        </div>
      </main>

      {/* Compare Modal */}
      <CompareModal
        item={activeModalItem}
        lang={lang}
        onClose={() => setActiveModalId(null)}
        onDownload={downloadSingle}
      />

      {/* Footer */}
      <footer className="mt-auto border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/60 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="font-display font-bold text-slate-700 dark:text-slate-300">
              Comperter Pro
            </span>
            <span>&bull;</span>
            <span>{dict.footer_tagline}</span>
          </div>
          <div>
            <span>100% Aman &amp; Diproses Lokal Tanpa Server Cloud</span>
          </div>
        </div>
      </footer>
    </>
  );
}
