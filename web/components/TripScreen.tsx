"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ApiError, getApi, type Api, type TripView } from "@/lib/api";
import { migrateLegacyUrl, readToken } from "@/lib/link";
import { dateRange } from "@/lib/format";
import { ErrorBox, Loading, useToast, type ToastAction } from "./ui";
import AdminView from "./AdminView";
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
  toast: (text: string, action?: ToastAction) => void;
}

function subscribeHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function currentToken(): string {
  return readToken(window.location.search, window.location.hash);
}

function message(e: unknown): string {
  return e instanceof ApiError ? e.message : "문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.";
}

export default function TripScreen() {
  const { tripId } = useParams<{ tripId: string }>();
  // 서버 렌더에서는 주소의 프래그먼트를 모르므로 null로 두고 불러오는 중으로 보인다.
  const token = useSyncExternalStore(subscribeHash, currentToken, () => null);
  const [view, setView] = useState<TripView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { show, node } = useToast();

  const reload = useCallback(async () => {
    try {
      const api = await getApi();
      setView(await api.getTrip(tripId, token ?? ""));
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, [tripId, token]);

  useEffect(() => {
    // 예전 ?k= 링크는 토큰을 프래그먼트로 옮겨 주소를 바꾼다.
    const { pathname, search, hash } = window.location;
    const next = migrateLegacyUrl(pathname, search, hash);
    if (next) window.history.replaceState(window.history.state, "", next);
  }, []);

  useEffect(() => {
    if (!token) return;
    let live = true;
    getApi()
      .then((api) => api.getTrip(tripId, token))
      .then(
        (next) => live && setView(next),
        (e) => live && setError(message(e)),
      );
    return () => {
      live = false;
    };
  }, [tripId, token]);

  const run = useCallback(
    async (fn: (api: Api) => Promise<TripView | void>) => {
      try {
        const api = await getApi();
        const next = await fn(api);
        if (next) setView(next);
        else setView(await api.getTrip(tripId, token ?? ""));
        return true;
      } catch (e) {
        show(message(e));
        return false;
      }
    },
    [tripId, token, show],
  );

  if (token === null) return <Loading label="여행을 불러오는 중이에요" />;
  if (!token) {
    return (
      <main className="px-5 pt-16">
        <ErrorBox message="주소에 여행 열쇠가 없어요. 받은 링크를 그대로 열어 주세요." />
        <Link href="/" className="mt-4 inline-flex min-h-12 items-center text-accent">
          처음으로
        </Link>
      </main>
    );
  }
  if (error && !view) {
    return (
      <main className="px-5 pt-16">
        <ErrorBox message={error} onRetry={reload} />
        <Link href="/" className="mt-4 inline-flex min-h-12 items-center text-accent">
          처음으로
        </Link>
      </main>
    );
  }
  if (!view) return <Loading label="여행을 불러오는 중이에요" />;

  const apply = (next: TripView) =>
    // 동시에 올린 사진의 응답은 순서가 섞일 수 있어 결제가 줄어드는 응답은 건너뛴다.
    setView((prev) => (prev && next.expenses.length < prev.expenses.length ? prev : next));
  const ctx: TripCtx = { view, tripId, token, run, reload, apply, toast: show };
  return (
    <>
      <header className="px-5 pt-3">
        <Link href="/" className="-ml-2 inline-flex min-h-11 items-center px-2 text-[15px] font-bold text-accent">
          Travill
        </Link>
        <div className="mt-2 flex items-start justify-between gap-3">
          <h1 className="text-[22px] font-bold leading-snug">{view.trip.name}</h1>
          {view.trip.status === "finalized" && (
            <span className="mt-1 shrink-0 rounded-md bg-ok-soft px-2 py-0.5 text-[13px] font-semibold text-ok">정산 확정</span>
          )}
        </div>
        <p className="mt-0.5 text-[15px] text-ink-3">
          {dateRange(view.trip.start_date, view.trip.end_date)}, {view.members.length}명
        </p>
        {view.trip.is_demo && (
          <p className="mt-3 text-[14px] text-ink-2">예시 여행이에요. 마음껏 바꿔 봐도 되고, 사진 올리기만 막혀 있어요.</p>
        )}
      </header>
      {view.role === "admin" ? <AdminView ctx={ctx} /> : <MemberView ctx={ctx} />}
      {node}
    </>
  );
}
