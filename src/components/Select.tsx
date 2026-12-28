import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

type Option = { value: string; children: ReactNode; disabled?: boolean };

// Keep option declarations beside their driver capability checks at the call site.
export function Select({
  value,
  children,
  disabled,
  className,
  onValueChange,
  "aria-label": label,
}: {
  value: string | number;
  children: ReactNode;
  disabled?: boolean;
  className?: string;
  onValueChange: (value: string) => void;
  "aria-label": string;
}) {
  const options = Children.toArray(children)
    .filter(isValidElement)
    .map((child) => {
      const props = child.props as Option;
      return { ...props, value: String(props.value) };
    });
  const selected = options.findIndex((option) => option.value === String(value));
  const [open, setOpen] = useState(false);
  const [portal, setPortal] = useState<Element | null>(null);
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    minWidth: number;
    maxWidth: number;
    maxHeight: number;
  } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef({ text: "", time: 0 });
  const id = useId();
  const enabled = options
    .map((option, index) => (option.disabled ? -1 : index))
    .filter((index) => index >= 0);
  const show = () => {
    if (trigger.current?.matches(":disabled") || !enabled.length) return;
    setActive(selected >= 0 && !options[selected]?.disabled ? selected : enabled[0]!);
    search.current = { text: "", time: 0 };
    // Top-layer <dialog> 内的菜单必须挂到当前 dialog 中，否则会被 top-layer 遮挡。
    setPortal(
      trigger.current?.closest("dialog") ?? trigger.current?.closest(".app-shell") ?? document.body,
    );
    setPosition(null);
    setOpen(true);
  };
  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.disabled || trigger.current?.matches(":disabled")) return;
    onValueChange(option.value);
    setOpen(false);
    trigger.current?.focus();
  };

  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const anchor = trigger.current.closest<HTMLElement>("[data-select-anchor]") ?? trigger.current;
    const rect = anchor.getBoundingClientRect();
    const maxAllowedWidth = Math.min(Math.max(rect.width, 460), window.innerWidth - 16);
    const minWidth = Math.min(Math.max(rect.width, 180), maxAllowedWidth);
    const below = window.innerHeight - rect.bottom - 8;
    const above = rect.top - 8;

    const measuredWidth = menu.current
      ? Math.min(
          maxAllowedWidth,
          Math.max(minWidth, Math.ceil(menu.current.getBoundingClientRect().width)),
        )
      : minWidth;
    const measuredHeight = menu.current
      ? Math.min(280, Math.ceil(menu.current.scrollHeight))
      : Math.min(280, options.length * 36 + 10);

    const openBelow = below >= measuredHeight || below >= above;
    const available = openBelow ? below : above;
    const maxHeight = Math.max(48, Math.min(280, available));
    const finalHeight = Math.min(measuredHeight, maxHeight);
    setPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - measuredWidth - 8)),
      top: openBelow ? rect.bottom + 4 : Math.max(8, rect.top - finalHeight - 4),
      minWidth,
      maxWidth: maxAllowedWidth,
      maxHeight,
    });
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const outside = (event: PointerEvent) => {
      if (
        !menu.current?.contains(event.target as Node) &&
        !trigger.current?.contains(event.target as Node)
      )
        close();
    };
    const scroll = (event: Event) => {
      if (!menu.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, open, id]);
  useEffect(() => {
    if (!open) return;
    const closeIfDisabled = () => {
      if (trigger.current?.matches(":disabled")) setOpen(false);
    };
    closeIfDisabled();
    const observer = new MutationObserver(closeIfDisabled);
    const fieldset = trigger.current?.closest("fieldset");
    if (fieldset) observer.observe(fieldset, { attributes: true, attributeFilter: ["disabled"] });
    return () => observer.disconnect();
  }, [open, disabled]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`select-trigger flex min-w-0 items-center justify-between gap-1 text-left ${className ?? ""}`}
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        disabled={disabled}
        title={
          typeof options[selected]?.children === "string" ? options[selected].children : undefined
        }
        onClick={() => (open ? setOpen(false) : show())}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            return;
          }
          if (event.key === "Tab") {
            setOpen(false);
            return;
          }
          if (["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            if (!open) {
              show();
              return;
            }
            if (event.key === "Enter" || event.key === " ") {
              choose(active);
              return;
            }
            const at = enabled.indexOf(active);
            setActive(
              event.key === "Home"
                ? enabled[0]!
                : event.key === "End"
                  ? enabled.at(-1)!
                  : enabled[
                      Math.max(
                        0,
                        Math.min(enabled.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)),
                      )
                    ]!,
            );
          } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            const now = Date.now();
            search.current.text =
              (now - search.current.time > 700 ? "" : search.current.text) +
              event.key.toLocaleLowerCase();
            search.current.time = now;
            const text = (node: ReactNode): string =>
              Children.toArray(node)
                .map((part) =>
                  isValidElement(part)
                    ? text((part.props as { children: ReactNode }).children)
                    : typeof part === "string" || typeof part === "number"
                      ? String(part)
                      : "",
                )
                .join("");
            const match = enabled.find((index) =>
              text(options[index]!.children).toLocaleLowerCase().startsWith(search.current.text),
            );
            if (match !== undefined) {
              if (open) setActive(match);
              else onValueChange(options[match]!.value);
            }
          }
        }}
      >
        <span className="min-w-0 flex-1 truncate">
          {options[selected]?.children ?? (String(value) || "—")}
        </span>
        <ChevronDown size={12} className="select-chevron shrink-0 text-muted" aria-hidden="true" />
      </button>
      {open &&
        portal &&
        createPortal(
          <div
            ref={menu}
            id={id}
            role="listbox"
            aria-label={label}
            data-ready={position ? "true" : undefined}
            className="select-menu fixed z-[200] w-max overflow-y-auto p-1"
            style={
              position ?? {
                left: -9999,
                top: -9999,
                minWidth: 180,
                maxWidth: 460,
                maxHeight: 280,
                visibility: "hidden",
              }
            }
            onPointerDown={(event) => event.preventDefault()}
          >
            {options.map((option, index) => (
              <div
                key={option.value}
                id={`${id}-${index}`}
                role="option"
                aria-selected={index === selected}
                aria-disabled={option.disabled || undefined}
                data-active={index === active}
                className="select-option flex min-h-8 items-center gap-2 px-2 py-1.5 text-xs"
                onPointerMove={() => {
                  if (!option.disabled) setActive(index);
                }}
                onClick={() => choose(index)}
              >
                <span className="min-w-0 flex-1 break-words">{option.children}</span>
                {index === selected && <Check size={14} className="shrink-0" aria-hidden="true" />}
              </div>
            ))}
          </div>,
          portal,
        )}
    </>
  );
}
