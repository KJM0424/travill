"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { getApi, type Me } from "./api";
import { getSession, subscribeSession } from "./session";

const RETURN_KEY = "travill.after-login";
const ME_REFRESH_MS = 30_000;
const ME_CHANGED = "travill-me-changed";

/** 알림을 읽음으로 바꾼 것처럼 Me가 바뀌었을 때 다른 화면(머리말 개수)도 다시 받게 한다. */
export function notifyMeChanged(): void {
  window.dispatchEvent(new Event(ME_CHANGED));
}

/** 로그인 세션. 서버 렌더에서는 null. */
export function useSession() {
  return useSyncExternalStore(subscribeSession, getSession, () => null);
}

/** 로그인한 동안 GET /api/me를 30초마다 다시 받는다. */
export function useMe() {
  const session = useSession();
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    if (!getSession()) return;
    try {
      const api = await getApi();
      setMe(await api.me());
      setFailed(false);
    } catch {
      setFailed(true);
      // 다음 차례에 다시 받는다. 세션이 끝났으면 api가 로그아웃 상태로 돌린다.
    }
  }, []);
  useEffect(() => {
    if (!session) return;
    let live = true;
    const tick = () => {
      if (live && document.visibilityState === "visible") load();
    };
    tick();
    const timer = setInterval(tick, ME_REFRESH_MS);
    window.addEventListener("focus", tick);
    window.addEventListener(ME_CHANGED, tick);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", tick);
      window.removeEventListener(ME_CHANGED, tick);
    };
  }, [session, load]);
  return { me: session ? me : null, failed: Boolean(session) && failed, session, reload: load };
}

/** 로그인 뒤 돌아올 주소(토큰이 든 #k= 포함)를 탭 안에만 기억한다. 서버로 보내지 않는다. */
export function rememberReturn(): void {
  try {
    window.sessionStorage.setItem(RETURN_KEY, window.location.pathname + window.location.hash);
  } catch {
    // 기억하지 못하면 첫 화면으로 돌아간다.
  }
}

/** 로그인 뒤 갈 주소. 한 번 읽으면 지운다. */
export function takeReturn(): string {
  try {
    const path = window.sessionStorage.getItem(RETURN_KEY);
    window.sessionStorage.removeItem(RETURN_KEY);
    if (path && path.startsWith("/") && !path.startsWith("//")) return path;
  } catch {
    // 아래로
  }
  return "/";
}
