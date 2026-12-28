import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

type ToolbarPopoverProps = {
  title: string;
  caption: string;
  onClose: () => void;
  className: string;
  footer?: ReactNode;
  children: ReactNode;
};

/** 顶栏右侧锚定浮层：无全屏暗遮罩，透明点击承接层覆盖预览 iframe，不干扰内部 Select 菜单与顶栏切换。 */
export function ToolbarPopover({
  title,
  caption,
  onClose,
  className,
  footer,
  children,
}: ToolbarPopoverProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape") return;
      event.preventDefault();
      onCloseRef.current();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        panelRef.current?.contains(target) ||
        target.closest(".select-menu, .info-tip-popover, [data-popover-trigger]")
      ) {
        return;
      }
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  return (
    <>
      {/* 仅覆盖 40px 顶栏以下的工作区（含 PDF iframe），确保点击预览区也能轻关闭且不阻断顶栏按钮直切。 */}
      <div
        className="fixed inset-x-0 top-10 bottom-0 z-40"
        aria-hidden="true"
        onMouseDown={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        className={`toolbar-popover fixed top-11 z-50 flex max-w-[calc(100vw-24px)] flex-col overflow-hidden ${className}`}
      >
        <div className="shrink-0 border-b border-line px-3.5 py-2.5">
          <h2 id={titleId} className="m-0 text-sm font-semibold tracking-tight text-ink">
            {title}
          </h2>
          <span className="mt-0.5 block text-[11px] text-muted">{caption}</span>
        </div>

        <div className="scroller min-h-0 flex-1 overflow-auto">{children}</div>

        {footer && <div className="shrink-0 border-t border-line p-2.5">{footer}</div>}
      </div>
    </>
  );
}
