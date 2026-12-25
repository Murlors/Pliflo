import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AppPreferences, PrinterCapabilities, PrinterInfo, PrinterStatus } from "../app/types";

type ScopedState<T> = {
  printer: string;
  refresh: number;
  value: T;
};

export function usePrinters(
  printerPreference: AppPreferences["printerPreference"],
  onError: (message: string) => void,
  onCapabilities?: (capabilities: PrinterCapabilities) => void,
) {
  const [printers, setPrinters] = useState<PrinterInfo[]>([]);
  const [selectedPrinter, setSelectedPrinter] = useState("");
  const [capabilitiesState, setCapabilitiesState] =
    useState<ScopedState<PrinterCapabilities> | null>(null);
  const [statusState, setStatusState] = useState<ScopedState<PrinterStatus> | null>(null);
  const [unavailablePrinter, setUnavailablePrinter] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const onErrorRef = useRef(onError);
  const onCapabilitiesRef = useRef(onCapabilities);

  useEffect(() => {
    onErrorRef.current = onError;
    onCapabilitiesRef.current = onCapabilities;
  }, [onCapabilities, onError]);

  const refreshPrinters = useCallback(async () => {
    setRefreshToken((value) => value + 1);
    try {
      const result = await invoke<PrinterInfo[]>("list_printers");
      setPrinters(result);
      setSelectedPrinter((current) => {
        if (current && result.some((printer) => printer.name === current)) return current;
        const last = localStorage.getItem("pliflo-last-printer") ?? "";
        if (printerPreference === "last" && result.some((printer) => printer.name === last)) {
          return last;
        }
        return result.find((printer) => printer.isDefault)?.name || result[0]?.name || "";
      });
    } catch (error) {
      onErrorRef.current(String(error));
    }
  }, [printerPreference]);

  const selectPrinter = useCallback(
    (printer: string) => {
      setSelectedPrinter(printer);
      if (printerPreference === "last") {
        localStorage.setItem("pliflo-last-printer", printer);
      }
    },
    [printerPreference],
  );

  // 打印机列表属于外部系统同步，初始化与偏好变化时拉取。
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => void refreshPrinters(), [refreshPrinters]);

  useEffect(() => {
    if (!selectedPrinter) return;
    let cancelled = false;
    void invoke<PrinterCapabilities>("get_printer_capabilities", { printer: selectedPrinter })
      .then((value) => {
        if (!cancelled) {
          setCapabilitiesState({ printer: selectedPrinter, refresh: refreshToken, value });
          onCapabilitiesRef.current?.(value);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCapabilitiesState((current) =>
            current?.printer === selectedPrinter ? null : current,
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPrinter, refreshToken]);

  useEffect(() => {
    if (!selectedPrinter) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const value = await invoke<PrinterStatus>("get_printer_status", {
          printer: selectedPrinter,
        });
        if (!cancelled) {
          setStatusState({ printer: selectedPrinter, refresh: refreshToken, value });
          setUnavailablePrinter((current) => (current === selectedPrinter ? null : current));
        }
      } catch {
        if (!cancelled) setUnavailablePrinter(selectedPrinter);
      }
      if (!cancelled) timer = window.setTimeout(() => void poll(), 5000);
    };
    void poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedPrinter, refreshToken]);

  const printerCapabilities =
    capabilitiesState?.printer === selectedPrinter && capabilitiesState.refresh === refreshToken
      ? capabilitiesState.value
      : null;

  const printerStatus = statusState?.printer === selectedPrinter ? statusState.value : null;
  const printerStatusUnavailable = unavailablePrinter === selectedPrinter;

  return {
    printers,
    selectedPrinter,
    printerCapabilities,
    printerStatus,
    printerStatusUnavailable,
    refreshPrinters,
    selectPrinter,
  };
}
