"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiError, getApi, type Api, type TripView } from "@/lib/api";
import { migrateLegacyUrl, readToken } from "@/lib/link";
import { dateRange } from "@/lib/format";
import { ErrorBox, Loading, useToast, type ToastAction } from "./ui";
import AdminView from "./AdminView";
import AccountBadge from "./AccountBadge";
import LoginHint from "./LoginHint";
import { useSession } from "@/lib/account";
import MemberView from "./MemberView";

export interface TripCtx {
  view: TripView;
  tripId: string;
  token: string;
  /** API를 불러 응답의 TripView로 화면을 바꾼다. 실패하면 메시지를 알려 주고 false. */
  run: (fn: (api: Api) => Promise<TripView | void>) => Promise<boolean>;
  reload: () => Promise<void>;
  /** 이미 받은 TripView로 화면을 바꾼다(영수증을 한 장씩 읽을 때). */
  apply: (next: TripView) => void;
  /** 자동 갱신을 멈춘다(시트를 열었거나 사진을 올리는 동안). 돌려받은 함수로 다시 켠다. */
  pause: () => () => void;
  toast: (text: string, action?: ToastAction, opts?: { error?: boolean }) => void;
  /** run과 같지만 실패를 토스트로 띄우지 않고 그 이유를 돌려준다(시트 안에 남기는 오류용). 성공하면 null. */
  runForSheet: (fn: (api: Api) => Promise<TripView | void>) => Promise<string | null>;
}

const REFRESH_MS = 5_000;

function subscribeHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function currentToken(): string {
  return readToken(window.location.search, window.location.hash);
}

interface LoadError {
  text: string;
  /** 연결 실패나 서버 오류(5xx)일 때만 다시 시도할 수 있게 한다. */
  retryable: boolean;
}

const NOT_FOUND_TEXT = "여행을 찾을 수 없어요. 받은 링크가 맞는지 확인해 주세요.";

/** 처음 불러오기 실패를 화면에 보일 모양으로 바꾼다. */
function loadError(e: unknown): LoadError {
  if (e instanceof ApiError) {
    if (e.status === 404) return { text: NOT_FOUND_TEXT, retryable: false };
    return { text: e.message, retryable: e.status === 0 || e.status >= 500 };
  }
  return { text: "문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.", retryable: true };
}

function message(e: unknown): string {
  return e instanceof ApiError ? e.message : "문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.";
}

export default function TripScreen() {
  const { tripId } = useParams<{ tripId: string }>();
  // 서버 렌더에서는 주소의 프래그먼트를 모르므로 null로 두고 불러오는 중으로 보인다.
  const token = useSyncExternalStore(subscribeHash, currentToken, () => null);
  // 토큰(#k=)이 없어도 로그인했으면 Bearer로 연다.
  const session = useSession();
  const sessionKey = session?.access_token ?? "";
  const claimed = useRef(false);
  const [view, setViewState] = useState<TripView | null>(null);
  const [error, setError] = useState<LoadError | null>(null);
  const { show, node } = useToast();
  const viewRef = useRef<TripView | null>(null);
  const viewJson = useRef("");
  // 화면을 바꿀 때마다 오르는 번호. 갱신 응답이 그사이 바뀐 화면을 덮지 않게 한다.
  const version = useRef(0);
  // 0보다 크면 자동 갱신을 건너뛴다(요청 중, 시트 열림, 사진 올리는 중).
  const holds = useRef(0);
  const refreshing = useRef(false);

  const setView = useCallback((next: TripView) => {
    const json = JSON.stringify(next);
    if (json === viewJson.current) return;
    viewJson.current = json;
    viewRef.current = next;
    version.current += 1;
    setViewState(next);
  }, []);

  const pause = useCallback(() => {
    holds.current += 1;
    let released = false;
    return () => {
      if (!released) holds.current -= 1;
      released = true;
    };
  }, []);

  const reload = useCallback(async () => {
    try {
      const api = await getApi();
      setView(await api.getTrip(tripId, token ?? ""));
      setError(null);
    } catch (e) {
      setError(loadError(e));
    }
  }, [tripId, token, setView]);

  useEffect(() => {
    // 예전 ?k= 링크는 토큰을 프래그먼트로 옮겨 주소를 바꾼다.
    const { pathname, search, hash } = window.location;
    const next = migrateLegacyUrl(pathname, search, hash);
    if (next) window.history.replaceState(window.history.state, "", next);
  }, []);

  useEffect(() => {
    if (token === null || (!token && !sessionKey)) return;
    let live = true;
    getApi()
      .then((api) => api.getTrip(tripId, token))
      .then(
        (next) => {
          if (live) setView(next);
        },
        (e) => {
          if (live) setError(loadError(e));
        },
      );
    return () => {
      live = false;
    };
  }, [tripId, token, sessionKey, setView]);

  // 친구와 총무의 변경이 서로의 화면에 몇 초 안에 보이도록 주기적으로 다시 받아 온다.
  useEffect(() => {
    if (token === null || (!token && !sessionKey)) return;
    async function refresh() {
      if (!viewRef.current || holds.current > 0 || refreshing.current || document.visibilityState !== "visible") return;
      refreshing.current = true;
      const started = version.current;
      try {
        const api = await getApi();
        const next = await api.getTrip(tripId, token ?? "");
        if (holds.current === 0 && version.current === started) setView(next);
      } catch {
        // 조용히 넘기고 다음 차례에 다시 시도한다.
      } finally {
        refreshing.current = false;
      }
    }
    const timer = setInterval(refresh, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refresh);
    };
  }, [tripId, token, sessionKey, setView]);

  // 총무 링크로 들어왔고 로그인한 상태면 이 여행을 내 계정에 저장한다(주인이 없을 때만).
  const needsClaim = Boolean(token && sessionKey && view?.role === "admin" && view.trip.owned === false);
  useEffect(() => {
    if (!needsClaim || claimed.current || !token) return;
    claimed.current = true;
    getApi()
      .then((api) => api.claim(tripId, token))
      .then(
        (next) => setView(next),
        () => {
          // 이미 다른 계정의 여행이면 링크로만 계속 쓴다.
        },
      );
  }, [needsClaim, tripId, token, setView]);

  const runForSheet = useCallback(
    async (fn: (api: Api) => Promise<TripView | void>) => {
      const release = pause();
      try {
        const api = await getApi();
        const next = await fn(api);
        if (next) setView(next);
        else setView(await api.getTrip(tripId, token ?? ""));
        return null;
      } catch (e) {
        return message(e);
      } finally {
        release();
      }
    },
    [tripId, token, pause, setView],
  );

  const run = useCallback(
    async (fn: (api: Api) => Promise<TripView | void>) => {
      const failed = await runForSheet(fn);
      if (failed) show(failed, undefined, { error: true });
      return failed === null;
    },
    [runForSheet, show],
  );

  if (token === null) return <Loading label="여행을 불러오는 중이에요" />;
  if (!token && !session) {
    return (
      <main className="px-5 pt-16">
        <ErrorBox message="주소에 여행 열쇠가 없어요. 받은 링크를 그대로 열거나, 이 여행이 저장된 계정으로 로그인해 주세요." />
        <div className="mt-4 flex gap-4">
          <Link href="/" className="inline-flex min-h-12 items-center text-accent">
            처음으로
          </Link>
          <LoginHint plain />
        </div>
      </main>
    );
  }
  if (error && !view) {
    return (
      <main className="px-5 pt-3">
        <div className="flex items-center justify-between">
          <Link href="/" className="-ml-2 inline-flex min-h-11 items-center px-2 text-[15px] font-bold text-accent">
            Travill
          </Link>
          <AccountBadge />
        </div>
        <div className="mt-10">
          <ErrorBox message={error.text} onRetry={error.retryable ? reload : undefined} />
        </div>
        <Link
          href="/"
          className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-surface px-4 font-semibold text-ink active:bg-line"
        >
          처음으로
        </Link>
      </main>
    );
  }
  if (!view) return <Loading label="여행을 불러오는 중이에요" />;

  const apply = (next: TripView) => {
    // 동시에 올린 사진의 응답은 순서가 섞일 수 있어 결제가 줄어드는 응답은 건너뛴다.
    const prev = viewRef.current;
    if (!prev || next.expenses.length >= prev.expenses.length) setView(next);
  };
  const ctx: TripCtx = { view, tripId, token: token ?? "", run, runForSheet, reload, apply, pause, toast: show };
  return (
    <>
      <header className="px-5 pt-3">
        <div className="flex items-center justify-between">
          <Link href="/" className="-ml-2 inline-flex min-h-11 items-center px-2 text-[15px] font-bold text-accent">
            Travill
          </Link>
          <AccountBadge />
        </div>
        <div className="mt-2 flex items-start justify-between gap-3">
          <h1 className="text-[22px] font-bold leading-snug">{view.trip.name}</h1>
          {view.trip.status === "finalized" && (
            <span className="mt-1 shrink-0 rounded-md bg-ok-soft px-2 py-0.5 text-[13px] font-semibold text-ok">정산 확정</span>
          )}
        </div>
        <p className="mt-0.5 text-[15px] text-ink-3">
          {dateRange(view.trip.start_date, view.trip.end_date)}, {view.members.length}명
        </p>
        {!session && view.role === "admin" && <LoginHint />}
      </header>
      {view.role === "admin" ? <AdminView ctx={ctx} /> : <MemberView ctx={ctx} />}
      {node}
    </>
  );
}
