import { CircleHelp } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

type TipPopoverProps = {
  trigger: ReactNode;
  triggerClassName: string;
  triggerLabel?: string;
  popoverClassName?: string;
  defaultSize?: { width: number; height: number };
  children: ReactNode;
};

/** 无障碍悬停/点击浮层：满足 WCAG 1.4.13（可悬停阅读、Esc/外部点击/滚动关闭）。 */
export function TipPopover({
  trigger,
  triggerClassName,
  triggerLabel,
  popoverClassName,
  defaultSize,
  children,
}: TipPopoverProps) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [portalTarget, setPortalTarget] = useState<Element | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  const fallbackWidth = defaultSize?.width ?? 220;
  const fallbackHeight = defaultSize?.height ?? 52;

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const show = useCallback(() => {
    cancelClose();
    setPortalTarget(triggerRef.current?.closest("dialog") ?? document.body);
    setOpen(true);
  }, [cancelClose]);

  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
    }, 140);
  }, [cancelClose]);

  const closeNow = useCallback(() => {
    cancelClose();
    setOpen(false);
  }, [cancelClose]);

  useEffect(() => cancelClose, [cancelClose]);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    const width = popoverRef.current?.offsetWidth ?? fallbackWidth;
    const height = popoverRef.current?.offsetHeight ?? fallbackHeight;
    const margin = 10;
    const left = Math.min(
      Math.max(margin, rect.left + rect.width / 2 - width / 2),
      window.innerWidth - width - margin,
    );
    const fitsAbove = rect.top - height - 8 >= margin;
    const top = fitsAbove ? rect.top - height - 6 : rect.bottom + 6;
    setCoords({ top, left });
  }, [fallbackHeight, fallbackWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeNow();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      closeNow();
    };
    const onScroll = () => closeNow();
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [closeNow, open, updatePosition]);

  return (
    <span className="inline-flex shrink-0 items-center">
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={scheduleClose}
        onFocus={show}
        onBlur={scheduleClose}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (open) closeNow();
          else show();
        }}
      >
        {trigger}
      </button>
      {open &&
        portalTarget &&
        createPortal(
          <div
            ref={popoverRef}
            id={id}
            role="tooltip"
            data-ready={coords ? "true" : undefined}
            className={`info-tip-popover${popoverClassName ? ` ${popoverClassName}` : ""}`}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
            style={
              coords
                ? { top: `${coords.top}px`, left: `${coords.left}px`, opacity: 1 }
                : { top: "-9999px", left: "-9999px", opacity: 0 }
            }
          >
            {children}
          </div>,
          portalTarget,
        )}
    </span>
  );
}

/** 无障碍 Toggletip：24px 触控目标的帮助图标入口。 */
export function InfoTip({ text, label }: { text: string; label: string }) {
  return (
    <TipPopover
      trigger={<CircleHelp size={12} aria-hidden="true" />}
      triggerClassName="info-tip-trigger"
      triggerLabel={label}
    >
      {text}
    </TipPopover>
  );
}
