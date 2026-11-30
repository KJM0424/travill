"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getApi, type AppNotification, type Me, type MyTrip } from "@/lib/api";
import { dateRange, won } from "@/lib/format";
import { notifyMeChanged } from "@/lib/account";
import { Skeleton } from "./ui";
import HeroImage from "./HeroImage";

const SKELETON_AFTER_MS = 300;
const NOTES_SHOWN = 5;

export const FIRST_TRIP_STEPS = [
  ["영수증 올리기", "사진을 올리면 AI가 가게, 시각, 금액을 읽어요."],
  ["일행 초대", "링크나 계정으로 일행을 부르면 각자 빠진 결제를 표시해요."],
  ["각자 보내기", "정산을 확정하면 누가 누구에게 얼마를 보낼지 나와요."],
] as const;

/** 확정됐고 내가 보낼 돈도 받을 돈도 남지 않은 여행. 받을 돈은 받았는지 알 수 없어 진행 중으로 둔다. */
function isDone(t: MyTrip): boolean {
  return t.status === "finalized" && t.pending_transfers === 0 && t.diff <= 0;
}

function tripState(t: MyTrip): { text: string; tone: string } {
  if (t.status === "finalized") {
    if (t.pending_transfers > 0) return { text: `보낼 돈 ${won(-t.diff)}`, tone: "text-bad" };
    if (t.diff > 0) return { text: `받을 돈 ${won(t.diff)}`, tone: "text-accent" };
    return { text: "정산 끝", tone: "text-ink-3" };
  }
  if (t.diff > 0) return { text: `받을 돈 ${won(t.diff)}`, tone: "text-accent" };
  if (t.diff < 0) return { text: `보낼 돈 ${won(-t.diff)}`, tone: "text-bad" };
  return { text: "주고받을 돈 없음", tone: "text-ink-3" };
}

/** 지금 할 일: 보낼 돈이 남은 여행, 총무인데 아직 확정하지 않은 여행. */
function todos(trips: MyTrip[]): { trip: MyTrip; title: string; detail: string }[] {
  const out: { trip: MyTrip; title: string; detail: string }[] = [];
  for (const t of trips) {
    if (t.status === "finalized" && t.pending_transfers > 0) {
      out.push({ trip: t, title: `${won(-t.diff)} 보내기`, detail: `${t.name}, ${t.pending_transfers}건 남음` });
    } else if (t.role === "admin" && t.status === "open") {
      out.push({ trip: t, title: "정산 확정하기", detail: `${t.name}, 아직 확정하지 않았어요` });
    }
  }
  return out;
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

const tripHref = (id: string) => `/t/${encodeURIComponent(id)}`;

/** 로그인한 사람의 첫 화면. me가 null이면 아직 받아 오는 중이다. */
export default function MyHome({ me, failed, onRetry }: { me: Me | null; failed: boolean; onRetry: () => void }) {
  // 뼈대는 300ms 넘게 걸릴 때만 보인다(빨리 오면 깜빡이지 않게).
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (me) return;
    const timer = setTimeout(() => setSlow(true), SKELETON_AFTER_MS);
    return () => clearTimeout(timer);
  }, [me]);

  if (!me) {
    if (failed) {
      return (
        <p className="mt-8 text-[15px] text-ink-2">
          내 여행을 불러오지 못했어요.{" "}
          <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center font-semibold text-accent">
            다시 시도하기
          </button>
        </p>
      );
    }
    if (!slow) return null;
    return (
      <div role="status" aria-label="내 여행을 불러오는 중이에요" className="mt-8">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center justify-between border-b border-line py-4">
            <div>
              <Skeleton className="h-4 w-36" />
              <Skeleton className="mt-2 h-3 w-24" />
            </div>
            <Skeleton className="h-4 w-20" />
          </div>
        ))}
      </div>
    );
  }

  // 계정의 기본 받을 계좌가 없으면(서버가 아직 주지 않는 undefined는 제외) 맨 위 할 일로 둔다.
  const needsPayout = me.user.payout === null;

  if (me.trips.length === 0) {
    return (
      <>
        {needsPayout && (
          <section className="mt-8" aria-labelledby="todo-title">
            <h2 id="todo-title" className="text-[17px] font-bold">
              지금 할 일
            </h2>
            <ul className="mt-2 border-t border-line">
              <PayoutTodo />
            </ul>
          </section>
        )}
        <FirstTrip />
        <Notifications unread={me.unread} />
      </>
    );
  }

  const tasks = todos(me.trips);
  const active = me.trips.filter((t) => !isDone(t));
  const past = me.trips.filter(isDone);
  return (
    <>
      {(tasks.length > 0 || needsPayout) && (
        <section className="mt-8" aria-labelledby="todo-title">
          <h2 id="todo-title" className="text-[17px] font-bold">
            지금 할 일
          </h2>
          <ul className="mt-2 border-t border-line">
            {needsPayout && <PayoutTodo />}
            {tasks.map(({ trip, title, detail }) => (
              <li key={trip.trip_id} className="border-b border-line">
                <Link
                  href={trip.status === "finalized" && trip.pending_transfers > 0 ? `${tripHref(trip.trip_id)}?focus=send` : tripHref(trip.trip_id)}
                  className="flex min-h-16 items-center justify-between gap-3 py-3 active:bg-surface"
                >
                  <div className="min-w-0">
                    <p className="font-semibold tabular-nums">{title}</p>
                    <p className="mt-0.5 truncate text-[14px] text-ink-3">{detail}</p>
                  </div>
                  <span className="shrink-0 text-[15px] font-semibold text-accent">바로 가기</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-10" aria-labelledby="my-trips">
        <h2 id="my-trips" className="text-[17px] font-bold">
          내 여행
        </h2>
        {active.length > 0 ? (
          <TripList trips={active} />
        ) : (
          <p className="mt-2 text-[15px] text-ink-2">진행 중인 여행이 없어요. 새 여행을 만들어 보세요.</p>
        )}
        {past.length > 0 && (
          <details className="group mt-2">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-[15px] text-ink-2">
              지난 여행 {past.length}개
              <span className="text-accent group-open:hidden">펼치기</span>
              <span className="hidden text-accent group-open:inline">접기</span>
            </summary>
            <TripList trips={past} />
          </details>
        )}
      </section>

      <Notifications unread={me.unread} />
    </>
  );
}

function PayoutTodo() {
  return (
    <li className="border-b border-line">
      <Link href="/me" className="flex min-h-16 items-center justify-between gap-3 py-3 active:bg-surface">
        <div className="min-w-0">
          <p className="font-semibold">받을 계좌를 등록해 두세요</p>
          <p className="mt-0.5 truncate text-[14px] text-ink-3">한 번 넣어 두면 여행마다 다시 넣지 않아요</p>
        </div>
        <span className="shrink-0 text-[15px] font-semibold text-accent">바로 가기</span>
      </Link>
    </li>
  );
}

function TripList({ trips }: { trips: MyTrip[] }) {
  return (
    <ul className="mt-2 border-t border-line">
      {trips.map((t) => {
        const state = tripState(t);
        return (
          <li key={t.trip_id} className="border-b border-line">
            <Link href={tripHref(t.trip_id)} className="flex min-h-16 items-center justify-between gap-3 py-3 active:bg-surface">
              <div className="min-w-0">
                <p className="truncate font-semibold">{t.name}</p>
                <p className="mt-0.5 text-[14px] text-ink-3">
                  {dateRange(t.start_date, t.end_date)}, {t.role === "admin" ? "총무" : "일행"}
                  {t.status === "finalized" ? ", 확정" : ", 정산 중"}
                </p>
              </div>
              <span className={`shrink-0 text-[15px] font-semibold tabular-nums ${state.tone}`}>{state.text}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function FirstTrip() {
  return (
    <section className="mt-8" aria-labelledby="first-trip">
      <HeroImage className="mb-6" />
      <h2 id="first-trip" className="text-[20px] font-bold leading-snug">
        첫 여행을 만들어 볼까요
      </h2>
      <p className="mt-1 text-[15px] text-ink-2">여행에서 쓴 돈을 세 단계로 정리해요.</p>
      <ol className="mt-6 border-t border-line">
        {FIRST_TRIP_STEPS.map(([title, body], i) => (
          <li key={title} className="flex gap-4 border-b border-line py-4">
            <span className="w-5 shrink-0 pt-px font-semibold tabular-nums text-ink-3">{i + 1}</span>
            <div>
              <p className="font-semibold">{title}</p>
              <p className="mt-0.5 text-[15px] text-ink-2">{body}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-6 text-[15px] text-ink-2">친구가 보낸 링크가 있나요? 그 링크를 열면 이 계정에 저장돼요.</p>
    </section>
  );
}

/** 알림. 하나도 없으면 아무것도 그리지 않는다. */
function Notifications({ unread }: { unread: number }) {
  const [notes, setNotes] = useState<AppNotification[] | null>(null);
  const [all, setAll] = useState(false);
  // 방금 우리가 읽음으로 바꿔 개수가 0이 된 것이면 목록을 다시 받지 않는다(굵은 표시를 이번에는 남긴다).
  const justRead = useRef(false);

  useEffect(() => {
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
        // 목록을 보여 줬으므로 읽음으로 바꾼다.
        if (list.some((n) => !n.read)) {
          await api.readNotifications();
          justRead.current = true;
          notifyMeChanged();
        }
      } catch {
        // 알림을 못 받아도 첫 화면의 나머지는 그대로 쓴다.
      }
    })();
    return () => {
      live = false;
    };
  }, [unread]);

  if (!notes || notes.length === 0) return null;
  const shown = all ? notes : notes.slice(0, NOTES_SHOWN);
  return (
    <section id="notifications" className="mt-10 scroll-mt-4" aria-labelledby="notes-title">
      <h2 id="notes-title" className="text-[17px] font-bold">
        알림
      </h2>
      <ul className="mt-2 border-t border-line">
        {shown.map((n) => {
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
              <Link href={n.trip_id ? tripHref(n.trip_id) : "/me"} className="flex gap-3 py-3 active:bg-surface">
                {body}
              </Link>
            </li>
          );
        })}
      </ul>
      {notes.length > NOTES_SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="mt-1 min-h-11 text-[15px] font-semibold text-accent">
          {all ? "접기" : `모두 보기 (${notes.length}개)`}
        </button>
      )}
    </section>
  );
}
