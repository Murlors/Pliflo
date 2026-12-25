import { useEffect, useRef } from "react";

type ShortcutHandlers = {
  disabled: boolean;
  onAddFiles: () => void;
  onFocusSearch: () => void;
  onOpenReview: () => void;
  onSelectDelta: (delta: -1 | 1) => void;
  onReorderDelta: (delta: -1 | 1) => void;
  onRemoveSelected: () => void;
};

function isInteractiveWidgetTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest('[role="combobox"], [role="listbox"], [role="menu"]'));
}

export function useKeyboardShortcuts(handlers: ShortcutHandlers) {
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
  }, [handlers]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const current = ref.current;
      if (
        current.disabled ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();

      if (mod && key === "o") {
        event.preventDefault();
        current.onAddFiles();
        return;
      }
      if (mod && key === "f") {
        event.preventDefault();
        current.onFocusSearch();
        return;
      }
      if (mod && key === "p") {
        event.preventDefault();
        current.onOpenReview();
        return;
      }

      if (isInteractiveWidgetTarget(event.target)) return;

      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (event.altKey) current.onReorderDelta(-1);
        else current.onSelectDelta(-1);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (event.altKey) current.onReorderDelta(1);
        else current.onSelectDelta(1);
        return;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        current.onRemoveSelected();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
