"use client";

import React, { useEffect } from "react";
import { Clock, Download, FileText, Image as ImageIcon, Trash2, X } from "lucide-react";
import { formatBytes } from "@/lib/converter";
import { HistoryEntry } from "@/lib/history";
import { Lang, translations } from "@/lib/i18n";

interface HistoryModalProps {
  isOpen: boolean;
  items: HistoryEntry[];
  lang: Lang;
  onClose: () => void;
  onDownload: (entry: HistoryEntry) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
}

export function HistoryModal({
  isOpen,
  items,
  lang,
  onClose,
  onDownload,
  onDelete,
  onClearAll,
}: HistoryModalProps) {
  const dict = translations[lang];

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    if (isOpen) window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const formatTime = (ts: number) => {
    try {
      return new Intl.DateTimeFormat(lang === "id" ? "id-ID" : "en-US", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(ts));
    } catch {
      return "";
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-blue-600" />
            <h2 className="font-display font-bold text-base text-slate-900 dark:text-white">
              {dict.history_title}
            </h2>
            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              {items.length}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {items.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="cursor-pointer px-2.5 py-1 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{dict.history_clear}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              aria-label="Close history"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {items.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <Clock className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
              <p className="text-sm text-slate-500 dark:text-slate-400">{dict.history_empty}</p>
            </div>
          ) : (
            items.map((entry) => {
              const isPdf = entry.mimeType === "application/pdf";
              const isDocx =
                entry.mimeType ===
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
              return (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
                        isPdf
                          ? "bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400"
                          : isDocx
                            ? "bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400"
                            : "bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400"
                      }`}
                    >
                      {isPdf || isDocx ? (
                        <FileText className="w-4 h-4" />
                      ) : (
                        <ImageIcon className="w-4 h-4" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <p
                        className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate"
                        title={entry.outputName}
                      >
                        {entry.outputName}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                        <span>
                          {formatBytes(entry.origSize)} → {formatBytes(entry.compressedSize)}
                        </span>
                        {entry.savingsPercent > 0 && (
                          <span className="px-1.5 py-0 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-sans font-bold text-[10px]">
                            -{entry.savingsPercent}%
                          </span>
                        )}
                        <span className="font-sans text-slate-400">
                          &bull; {formatTime(entry.createdAt)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => onDownload(entry)}
                      className="cursor-pointer px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{dict.card_btn_download}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(entry.id)}
                      className="cursor-pointer p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition"
                      title="Hapus"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
