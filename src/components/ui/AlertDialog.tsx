import React, { createContext, useContext, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';

interface AlertDialogContextValue {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  titleId: string;
  descriptionId: string;
  isBusy: boolean;
}

const AlertDialogContext = createContext<AlertDialogContextValue | null>(null);

const useAlertDialogContext = () => {
  const ctx = useContext(AlertDialogContext);
  if (!ctx) {
    throw new Error('AlertDialog components must be used within <AlertDialog>.');
  }
  return ctx;
};

interface AlertDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isBusy?: boolean;
  children: React.ReactNode;
}

export const AlertDialog: React.FC<AlertDialogProps> = ({
  open,
  onOpenChange,
  isBusy = false,
  children
}) => {
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        e.preventDefault();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, isBusy, onOpenChange]);

  if (!open || typeof document === 'undefined') return null;

  return (
    <AlertDialogContext.Provider
      value={{ open, onOpenChange, titleId, descriptionId, isBusy }}
    >
      {createPortal(children, document.body)}
    </AlertDialogContext.Provider>
  );
};

interface AlertDialogContentProps {
  className?: string;
  children: React.ReactNode;
}

export const AlertDialogContent: React.FC<AlertDialogContentProps> = ({
  className = '',
  children
}) => {
  const { titleId, descriptionId } = useAlertDialogContext();

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        onClick={e => e.stopPropagation()}
        className={`w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4 ${className}`}
      >
        {children}
      </div>
    </div>
  );
};

export const AlertDialogHeader: React.FC<{
  className?: string;
  children: React.ReactNode;
}> = ({ className = '', children }) => (
  <div className={`flex items-start gap-3 ${className}`}>{children}</div>
);

export const AlertDialogTitle: React.FC<{
  className?: string;
  children: React.ReactNode;
}> = ({ className = '', children }) => {
  const { titleId } = useAlertDialogContext();
  return (
    <h3
      id={titleId}
      className={`text-sm font-bold text-slate-900 dark:text-white leading-snug ${className}`}
    >
      {children}
    </h3>
  );
};

export const AlertDialogDescription: React.FC<{
  className?: string;
  children: React.ReactNode;
}> = ({ className = '', children }) => {
  const { descriptionId } = useAlertDialogContext();
  return (
    <p
      id={descriptionId}
      className={`mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed break-words ${className}`}
    >
      {children}
    </p>
  );
};

export const AlertDialogFooter: React.FC<{
  className?: string;
  children: React.ReactNode;
}> = ({ className = '', children }) => (
  <div className={`flex flex-wrap items-center justify-end gap-2 pt-1 ${className}`}>
    {children}
  </div>
);

interface AlertDialogCancelProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
}

export const AlertDialogCancel: React.FC<AlertDialogCancelProps> = ({
  className = '',
  disabled,
  onClick,
  children,
  ...props
}) => {
  const { onOpenChange, isBusy } = useAlertDialogContext();
  const isDisabled = Boolean(disabled || isBusy);

  return (
    <button
      type="button"
      disabled={isDisabled}
      onClick={e => {
        onClick?.(e);
        if (!e.defaultPrevented && !isDisabled) {
          onOpenChange(false);
        }
      }}
      className={`min-h-[44px] md:min-h-0 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
      {...props}
    >
      {children}
    </button>
  );
};

interface AlertDialogActionProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  isLoading?: boolean;
  loadingLabel?: string;
  tone?: 'indigo' | 'emerald' | 'amber' | 'rose';
  children: React.ReactNode;
}

export const AlertDialogAction: React.FC<AlertDialogActionProps> = ({
  className = '',
  disabled,
  isLoading = false,
  loadingLabel,
  tone = 'indigo',
  children,
  ...props
}) => {
  const { isBusy } = useAlertDialogContext();
  const isDisabled = Boolean(disabled || isBusy || isLoading);

  const toneClasses =
    tone === 'emerald'
      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
      : tone === 'amber'
      ? 'bg-amber-600 hover:bg-amber-700 text-white'
      : tone === 'rose'
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : 'bg-indigo-600 hover:bg-indigo-700 text-white';

  return (
    <button
      type="button"
      disabled={isDisabled}
      className={`min-h-[44px] md:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold shadow-xs transition disabled:opacity-60 disabled:cursor-not-allowed ${toneClasses} ${className}`}
      {...props}
    >
      {(isLoading || isBusy) && <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />}
      <span>{(isLoading || isBusy) && loadingLabel ? loadingLabel : children}</span>
    </button>
  );
};
