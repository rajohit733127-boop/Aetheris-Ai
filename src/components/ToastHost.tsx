import React from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import type { ToastItem } from '../types/app';

interface ToastHostProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastHost: React.FC<ToastHostProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-5 right-5 z-50 flex max-w-sm flex-col gap-2.5"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm shadow-lg transition-all ${
            toast.type === 'error'
              ? 'border-red-200 bg-white text-red-900 dark:border-red-900/60 dark:bg-[#1A1220] dark:text-red-200'
              : toast.type === 'success'
                ? 'border-blue-200 bg-white text-[#0B1B3B] dark:border-blue-900/60 dark:bg-[#0E1B33] dark:text-blue-100'
                : 'border-[#0B1B3B]/10 bg-white text-[#0B1B3B] dark:border-slate-700 dark:bg-[#0E1729] dark:text-slate-100'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
          ) : toast.type === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8] dark:text-blue-400" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#4A5D80] dark:text-slate-400" />
          )}
          <span className="flex-1 leading-snug">{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 text-[#4A5D80] hover:bg-[#EDF3FB] dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
