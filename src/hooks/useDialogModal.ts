import { useEffect, useRef } from "react";

/** 统一使用原生顶层 <dialog> 模态能力，并为不支持 closedby="any" 的 WebKit 补齐点击遮罩轻关闭。 */
export function useDialogModal(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    if (!dialog.open) dialog.showModal();

    // dialog.close() 按规范异步派发 close 事件；StrictMode 清理后立即重新 showModal() 时，
    // 上一轮遗留的 close 事件到达时 dialog.open 已为 true，需忽略以免误关当前弹窗。
    const handleClose = () => {
      if (dialog.open) return;
      onCloseRef.current();
    };
    dialog.addEventListener("close", handleClose);

    // Safari / WKWebView 暂未全面支持 closedby="any" 时的标准点击遮罩回退。
    const supportsClosedBy = "closedBy" in HTMLDialogElement.prototype;
    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    };
    if (!supportsClosedBy) {
      dialog.addEventListener("click", handleBackdropClick);
    }

    return () => {
      dialog.removeEventListener("close", handleClose);
      if (!supportsClosedBy) dialog.removeEventListener("click", handleBackdropClick);
      if (dialog.open) dialog.close();
    };
  }, []);

  return ref;
}
