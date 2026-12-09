"use client";

import { useCallback, useSyncExternalStore } from "react";
import { atollByCode, type AtollCode } from "@/lib/atolls";

const STORAGE_KEY = "thoofaan:atoll";
const CHANGE_EVENT = "thoofaan:atoll";
const DEFAULT_ATOLL: AtollCode = "K";

// Storage can throw in locked-down in-app browsers; the picker still works for the session.
function readStored(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function read(): AtollCode {
  const fromUrl = new URLSearchParams(window.location.search).get("atoll");
  const stored = readStored();
  return (atollByCode(fromUrl ?? "") ?? atollByCode(stored ?? ""))?.code ?? DEFAULT_ATOLL;
}

function subscribe(listener: () => void) {
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("popstate", listener);
  };
}

export function useSelectedAtoll() {
  const code = useSyncExternalStore(subscribe, read, () => DEFAULT_ATOLL);

  const select = useCallback((next: AtollCode) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {}
    const url = new URL(window.location.href);
    url.searchParams.set("atoll", next);
    window.history.replaceState(null, "", url);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  return [code, select] as const;
}
