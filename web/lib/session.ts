// 로그인 세션. access token과 refresh token을 localStorage에 둔다(docs/design-accounts.md 6장).

import type { Session } from "./api";

const KEY = "travill.session";
const listeners = new Set<() => void>();
let memory: Session | null = null;
let raw: string | null | undefined;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return memory ? JSON.stringify(memory) : null;
  }
}

/** 지금 세션. 없으면 null. */
export function getSession(): Session | null {
  if (typeof window === "undefined") return memory;
  const next = readRaw();
  if (next !== raw) {
    raw = next;
    try {
      memory = next ? (JSON.parse(next) as Session) : null;
    } catch {
      memory = null;
    }
  }
  return memory;
}

/** 세션을 저장하거나(null이면) 지운다. */
export function setSession(session: Session | null): void {
  memory = session;
  raw = session ? JSON.stringify(session) : null;
  try {
    if (session) window.localStorage.setItem(KEY, raw!);
    else window.localStorage.removeItem(KEY);
  } catch {
    // 저장하지 못해도 이번 화면에서는 로그인 상태가 유지된다.
  }
  listeners.forEach((fn) => fn());
}

/** useSyncExternalStore용 구독. */
export function subscribeSession(onChange: () => void): () => void {
  listeners.add(onChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) onChange();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}
