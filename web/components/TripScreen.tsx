"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ApiError, getApi, type Api, type TripView } from "@/lib/api";
import { ErrorBox, Loading, useToast } from "./ui";
import AdminView from "./AdminView";
import MemberView from "./MemberView";

export interface TripCtx {
  view: TripView;
  tripId: string;
  token: string;
  /** API를 불러 응답의 TripView로 화면을 바꾼다. 실패하면 메시지를 알려 주고 false. */
  run: (fn: (api: Api) => Promise<TripView | void>) => Promise<boolean>;
  reload: () => Promise<void>;
  toast: (text: string) => void;
}

function message(e: unknown): string {
  return e instanceof ApiError ? e.message : "문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.";
}

export default function TripScreen() {
  const { tripId } = useParams<{ tripId: string }>();
  const token = useSearchParams().get("k") ?? "";
  const [view, setView] = useState<TripView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { show, node } = useToast();

  const reload = useCallback(async () => {
    try {
      const api = await getApi();
      setView(await api.getTrip(tripId, token));
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }, [tripId, token]);

  useEffect(() => {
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
        else setView(await api.getTrip(tripId, token));
        return true;
      } catch (e) {
        show(message(e));
        return false;
      }
    },
    [tripId, token, show],
  );

  if (!token) {
    return (
      <main className="pt-16">
        <ErrorBox message="주소에 여행 열쇠가 없어요. 받은 링크를 그대로 열어 주세요." />
        <Link href="/" className="mt-4 inline-flex min-h-12 items-center text-accent">
          처음으로
        </Link>
      </main>
    );
  }
  if (error && !view) {
    return (
      <main className="pt-16">
        <ErrorBox message={error} onRetry={reload} />
        <Link href="/" className="mt-4 inline-flex min-h-12 items-center text-accent">
          처음으로
        </Link>
      </main>
    );
  }
  if (!view) return <Loading label="여행을 불러오는 중이에요" />;

  const ctx: TripCtx = { view, tripId, token, run, reload, toast: show };
  return (
    <>
      <header className="pt-6">
        <Link href="/" className="-ml-2 inline-flex min-h-12 items-center px-2 text-sm text-neutral-500">
          Travill
        </Link>
        <h1 className="text-2xl font-bold break-keep">{view.trip.name}</h1>
        <p className="mt-1 text-sm text-neutral-500">
          {view.trip.start_date} ~ {view.trip.end_date} · {view.members.length}명
          {view.trip.status === "finalized" && <span className="ml-2 font-semibold text-accent">정산 확정</span>}
        </p>
        {view.trip.is_demo && (
          <p className="mt-3 rounded-xl bg-accent-soft px-4 py-3 text-sm text-accent">
            예시 여행이에요. 마음껏 바꿔 봐도 돼요. 사진 올리기만 막혀 있어요.
          </p>
        )}
      </header>
      {view.role === "admin" ? <AdminView ctx={ctx} /> : <MemberView ctx={ctx} />}
      {node}
    </>
  );
}
