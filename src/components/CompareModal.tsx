"use client";

import React, { useEffect, useRef, useState } from "react";
import { Download, X } from "lucide-react";
import { formatBytes, ProcessResult } from "@/lib/converter";
import { Lang, translations } from "@/lib/i18n";

export interface FileItem {
  id: string;
  file: File;
  origUrl: string;
  origSize: number;
  name: string;
  isFromPdf?: boolean;
  isPdfDocument?: boolean;
  sourcePdfFile?: File;
  sourcePdfGroupId?: string;
  pdfDpi?: number;
  status: "pending" | "processing" | "done" | "error";
  result: ProcessResult | null;
  error: string | null;
}

interface CompareModalProps {
  item: FileItem | null;
  lang: Lang;
  onClose: () => void;
  onDownload: (item: FileItem) => void;
}

export function CompareModal({ item, lang, onClose, onDownload }: CompareModalProps) {
  const dict = translations[lang];
  const [splitPercent, setSplitPercent] = useState(50);
  const [isDragging, setIsDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSplitPercent(50);
  }, [item?.id]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    if (item) {
      window.addEventListener("keydown", handleKeyDown);
    }
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [item, onClose]);

  useEffect(() => {
    if (!isDragging) return;

    const updatePosition = (clientX: number) => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const offsetX = clientX - rect.left;
      const percent = Math.max(0, Math.min(100, (offsetX / rect.width) * 100));
      setSplitPercent(percent);
    };

    const onMouseMove = (e: MouseEvent) => updatePosition(e.clientX);
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches[0]) updatePosition(e.touches[0].clientX);
    };
    const onEnd = () => setIsDragging(false);

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onEnd);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onEnd);

    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onEnd);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onEnd);
    };
  }, [isDragging]);

  if (!item || !item.result) return null;

  const res = item.result;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="min-w-0 pr-4">
            <h2 className="font-display font-bold text-lg text-slate-900 dark:text-white truncate">
              {dict.modal_compare_title}
            </h2>
            <p className="text-xs text-slate-500 font-mono truncate">{item.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            aria-label="Close comparison modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Metrics */}
        <div className="grid grid-cols-3 divide-x divide-slate-100 dark:divide-slate-800 bg-slate-50 dark:bg-slate-800/40 text-center py-2.5 px-4 text-xs">
          <div>
            <span className="text-slate-400 block">{dict.modal_orig_size}</span>
            <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">
              {formatBytes(item.origSize)} ({res.origWidth}x{res.origHeight})
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">{dict.modal_comp_size}</span>
            <span className="font-bold text-emerald-600 dark:text-emerald-400 font-mono">
              {formatBytes(res.compressedSize)} ({res.width}x{res.height})
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">{dict.modal_savings}</span>
            <span className="font-bold text-blue-600 dark:text-blue-400 font-mono">
              -{res.savings.percent}%
            </span>
          </div>
        </div>

        {/* Split Viewer */}
        <div className="relative flex-1 min-h-[350px] max-h-[500px] bg-slate-900 select-none overflow-hidden flex items-center justify-center p-4">
          <div
            ref={containerRef}
            className="relative max-w-full max-h-full overflow-hidden rounded-xl border border-slate-700 shadow-lg cursor-ew-resize"
            onMouseDown={(e) => {
              setIsDragging(true);
              const rect = e.currentTarget.getBoundingClientRect();
              setSplitPercent(Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)));
            }}
            onTouchStart={(e) => {
              setIsDragging(true);
              if (e.touches[0]) {
                const rect = e.currentTarget.getBoundingClientRect();
                setSplitPercent(
                  Math.max(0, Math.min(100, ((e.touches[0].clientX - rect.left) / rect.width) * 100))
                );
              }
            }}
          >
            {/* Compressed */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={res.previewUrl || res.url}
              alt="Compressed"
              className="block max-w-full max-h-[460px] object-contain pointer-events-none"
            />

            {/* Original Clipped */}
            <div
              className="absolute inset-0 overflow-hidden pointer-events-none"
              style={{ width: `${splitPercent}%` }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.origUrl}
                alt="Original"
                className="block max-w-none h-full max-h-[460px] object-contain pointer-events-none"
              />
            </div>

            {/* Divider Handle */}
            <div
              className="absolute top-0 bottom-0 w-1 bg-white cursor-ew-resize shadow-md shadow-black/50 z-20 flex items-center justify-center touch-none"
              style={{ left: `${splitPercent}%` }}
            >
              <div className="w-8 h-8 rounded-full bg-white text-slate-800 shadow-lg flex items-center justify-center text-xs font-bold -translate-x-1/2 select-none">
                &harr;
              </div>
            </div>

            <span className="absolute top-3 left-3 z-10 px-2 py-1 rounded bg-black/60 backdrop-blur text-white text-[11px] font-semibold pointer-events-none">
              {dict.modal_badge_orig}
            </span>
            <span className="absolute top-3 right-3 z-10 px-2 py-1 rounded bg-blue-600/80 backdrop-blur text-white text-[11px] font-semibold pointer-events-none">
              {dict.modal_badge_comp}
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-900">
          <p className="text-xs text-slate-500">{dict.modal_drag_hint}</p>
          <button
            type="button"
            onClick={() => onDownload(item)}
            className="px-4 py-2 text-xs font-bold rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition flex items-center gap-1.5 shadow-sm"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{dict.btn_download_jpeg}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
