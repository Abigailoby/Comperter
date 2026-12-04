"use client";

import React from "react";
import { Lang } from "@/lib/i18n";

export function FlagIcon({ lang }: { lang: Lang }) {
  if (lang === "id") {
    return (
      <svg
        viewBox="0 0 24 16"
        className="w-5 h-3.5 rounded-[2px] border border-slate-200 dark:border-slate-700 flex-shrink-0"
        aria-hidden="true"
      >
        <rect width="24" height="8" y="0" fill="#E11D48" />
        <rect width="24" height="8" y="8" fill="#FFFFFF" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 16"
      className="w-5 h-3.5 rounded-[2px] border border-slate-200 dark:border-slate-700 flex-shrink-0"
      aria-hidden="true"
    >
      <rect width="24" height="16" fill="#012169" />
      <path d="M0,0 L24,16 M24,0 L0,16" stroke="#FFFFFF" strokeWidth="3" />
      <path d="M0,0 L24,16 M24,0 L0,16" stroke="#C8102E" strokeWidth="1.5" />
      <path d="M12,0 L12,16 M0,8 L24,8" stroke="#FFFFFF" strokeWidth="5" />
      <path d="M12,0 L12,16 M0,8 L24,8" stroke="#C8102E" strokeWidth="3" />
    </svg>
  );
}
