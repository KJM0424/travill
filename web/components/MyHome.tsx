"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getApi, type AppNotification, type Me } from "@/lib/api";
import { dateRange, won } from "@/lib/format";
import { notifyMeChanged } from "@/lib/account";
import { Empty, Skeleton } from "./ui";

function tripState(t: Me["trips"][number]): { text: string; tone: string } {
  if (t.status === "finalized") {
    if (t.pending_transfers > 0) return { text: `보낼 돈 ${t.pending_transfers}건 남음`, tone: "text-bad" };
    if (t.diff > 0) return { text: `받을 돈 ${won(t.diff)}`, tone: "text-accent" };
    return { text: "정산 끝", tone: "text-ok" };
  }
  if (t.diff > 0) return { text: `받을 돈 ${won(t.diff)}`, tone: "text-accent" };
  if (t.diff < 0) return { text: `보낼 돈 ${won(-t.diff)}`, tone: "text-bad" };
  return { text: "정산 중", tone: "text-ink-3" };
}

function timeAgo(iso: string): string {
  const then = Date.parse(iso.endsWith("Z") || iso.includes("+") ? iso : `${iso}Z`);
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (Number.isNaN(minutes)) return "";
  if (minutes < 1) return "방금";
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}시간 전`;
  return `${Math.round(minutes / 1440)}일 전`;
}

/** 로그인한 사람의 첫 화면 윗부분: 내 여행과 알림. */
export default function MyHome({ me }: { me: Me | null }) {
  const [notes, setNotes] = useState<AppNotification[] | null>(null);
  const unread = me?.unread ?? 0;
  const lastUnread = useRef(-1);
  // 방금 우리가 읽음으로 바꿔 개수가 0이 된 것이면 목록을 다시 받지 않는다(굵은 표시를 이번에는 남긴다).
  const justRead = useRef(false);

  useEffect(() => {
    if (!me || lastUnread.current === unread) return;
    lastUnread.current = unread;
    if (justRead.current && unread === 0) {
      justRead.current = false;
      return;
    }
    let live = true;
    (async () => {
      try {
        const api = await getApi();
        const list = await api.notifications();
        if (!live) return;
        setNotes(list);
        // 목록을 보여 줬으므로 읽음으로 바꾼다. 화면의 굵은 표시는 이번에는 그대로 둔다.
        if (list.some((n) => !n.read)) {
          await api.readNotifications();
          justRead.current = true;
          notifyMeChanged();
        }
      } catch {
        if (live) setNotes((prev) => prev ?? []);
      }
    })();
    return () => {
      live = false;
    };
  }, [me, unread]);

  return (
    <>
      <section className="mt-8" aria-labelledby="my-trips">
        <h2 id="my-trips" className="text-[17px] font-bold">
          내 여행
        </h2>
        {!me ? (
          <div className="mt-3 flex flex-col gap-3">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : me.trips.length === 0 ? (
          <Empty title="아직 여행이 없어요">새 여행을 만들거나, 받은 링크를 열면 여기에 모여요.</Empty>
        ) : (
          <ul className="mt-2 border-t border-line">
            {me.trips.map((t) => {
              const state = tripState(t);
              return (
                <li key={t.trip_id} className="border-b border-line">
                  <Link href={`/t/${encodeURIComponent(t.trip_id)}`} className="flex min-h-16 items-center justify-between gap-3 py-3 active:bg-surface">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{t.name}</p>
                      <p className="mt-0.5 text-[14px] text-ink-3">
                        {dateRange(t.start_date, t.end_date)}
                        {t.role === "admin" ? ", 총무" : t.member_name ? `, ${t.member_name}` : ""}
                      </p>
                    </div>
                    <span className={`shrink-0 text-[15px] font-semibold tabular-nums ${state.tone}`}>{state.text}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section id="notifications" className="mt-10 scroll-mt-4" aria-labelledby="notes-title">
        <h2 id="notes-title" className="text-[17px] font-bold">
          알림
        </h2>
        {notes === null ? (
          <Skeleton className="mt-3 h-12 w-full" />
        ) : notes.length === 0 ? (
          <p className="mt-2 text-[15px] text-ink-3">새 알림이 없어요.</p>
        ) : (
          <ul className="mt-2 border-t border-line">
            {notes.slice(0, 10).map((n) => {
              const body = (
                <>
                  <span aria-hidden className={`mt-2 h-2 w-2 shrink-0 rounded-full ${n.read ? "bg-transparent" : "bg-accent"}`} />
                  <div className="min-w-0 flex-1">
                    <p className={n.read ? "text-ink-2" : "font-semibold"}>{n.message}</p>
                    <p className="mt-0.5 text-[13px] text-ink-3">{timeAgo(n.created_at)}</p>
                  </div>
                </>
              );
              return (
                <li key={n.id} className="border-b border-line">
                  {n.trip_id ? (
                    <Link href={`/t/${encodeURIComponent(n.trip_id)}`} className="flex gap-3 py-3 active:bg-surface">
                      {body}
                    </Link>
                  ) : (
                    <div className="flex gap-3 py-3">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
