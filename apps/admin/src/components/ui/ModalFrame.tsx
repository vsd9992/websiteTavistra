import React, { useEffect } from "react";

interface ModalFrameProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
  zIndexClass?: string;
}

/**
 * Reusable accessible modal shell with sticky header, scrollable body,
 * and sticky footer action bar so primary buttons remain visible on 850px viewports.
 */
export function ModalFrame({
  title,
  subtitle,
  badge,
  onClose,
  children,
  footer,
  maxWidthClass = "max-w-2xl",
  zIndexClass = "z-50",
}: ModalFrameProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-[#040B1A]/75 backdrop-blur-sm p-4`}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`w-full ${maxWidthClass} max-h-[90vh] flex flex-col rounded-2xl surface-card overflow-hidden shadow-2xl`}
      >
        <div className="px-6 py-4 border-b border-theme flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0 space-y-0.5">
            {badge && <div className="mb-1">{badge}</div>}
            <h3 className="text-base font-bold ink-primary truncate">{title}</h3>
            {subtitle && <p className="text-xs ink-secondary">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-raised btn-raised-neutral px-3 py-1.5 text-xs font-semibold shrink-0"
            aria-label="Close modal"
          >
            ✕ Close
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1 space-y-4 text-xs">{children}</div>

        {footer && (
          <div className="px-6 py-4 border-t border-theme surface-sub flex items-center justify-between gap-3 flex-wrap shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
