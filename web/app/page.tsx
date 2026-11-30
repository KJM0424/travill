"use client";

import Link from "next/link";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { getApi, isFakeApi } from "@/lib/api";
import { tripPath } from "@/lib/link";
import { savedTrips, savedTripsRaw, subscribeLocal } from "@/lib/local";
import { BottomBar } from "@/components/ui";
import AccountBadge from "@/components/AccountBadge";
import MyHome from "@/components/MyHome";
import { rememberReturn, useMe } from "@/lib/account";

const STEPS = [
  ["영수증 올리기", "총무가 사진을 올리면 AI가 가게, 시각, 금액을 읽어요."],
  ["링크 공유", "일행은 링크로 들어와 자기가 빠진 결제만 표시해요."],
  ["각자 보내기", "정산을 확정하면 누가 누구에게 얼마를 보낼지 나와요."],
] as const;

const primaryLink =
  "inline-flex min-h-12 items-center justify-center rounded-xl bg-accent px-4 font-semibold text-white active:bg-accent-press";
const secondaryLink =
  "inline-flex min-h-12 items-center justify-center rounded-xl bg-surface px-4 font-semibold text-ink active:bg-line";

export default function Home() {
  const raw = useSyncExternalStore(subscribeLocal, savedTripsRaw, () => "[]");
  const local = useMemo(() => savedTrips(raw), [raw]);
  const { session, me, failed, reload } = useMe();

  useEffect(() => {
    // 무료 서버가 잠들어 있으면 첫 요청이 느리므로 첫 화면에서 미리 깨운다.
    getApi().then((api) => api.wake());
  }, []);

  // 로그인했어도 계정에 저장되지 않은, 이 기기에서 만든 여행은 따로 보여 준다.
  const known = new Set(me?.trips.map((t) => t.trip_id) ?? []);
  const deviceOnly = session ? (me ? local.filter((t) => !known.has(t.trip_id)) : []) : local;
  const firstTrip = Boolean(session && me && me.trips.length === 0);

  return (
    <main className="px-5 pt-3">
      <div className="flex items-center justify-between">
        <p className="text-[15px] font-bold text-accent">Travill</p>
        <AccountBadge />
      </div>

      {session ? (
        <>
          <h1 className="mt-6 text-[22px] font-bold leading-snug">{session.user.display_name}님, 어떤 여행을 정산할까요?</h1>
          <MyHome me={me} failed={failed} onRetry={reload} />
        </>
      ) : (
        <>
          <h1 className="mt-10 text-[24px] font-bold leading-[1.4]">
            여행에서 쓴 돈, 영수증만 올리면 누가 얼마 보낼지 정리해 드려요
          </h1>
          <ol className="mt-10 border-t border-line">
            {STEPS.map(([title, body], i) => (
              <li key={title} className="flex gap-4 border-b border-line py-4">
                <span className="w-5 shrink-0 pt-px font-semibold tabular-nums text-ink-3">{i + 1}</span>
                <div>
                  <p className="font-semibold">{title}</p>
                  <p className="mt-0.5 text-[15px] text-ink-2">{body}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-6 text-[15px] text-ink-2">
            로그인하면 여행이 계정에 남아 링크 없이 다시 열 수 있어요.{" "}
            <Link href="/signup" onClick={rememberReturn} className="font-semibold text-accent">
              가입하기
            </Link>
          </p>
        </>
      )}

      {deviceOnly.length > 0 && (
        <section className="mt-10" aria-labelledby="device-trips">
          <h2 id="device-trips" className="text-[15px] font-semibold text-ink-2">
            {session ? "이 기기에서 만든 여행" : "이어서 하기"}
          </h2>
          <ul className="mt-2 border-t border-line">
            {deviceOnly.map((t) => (
              <li key={t.trip_id} className="border-b border-line">
                <Link href={tripPath(t.trip_id, t.admin_token)} className="flex min-h-14 items-center justify-between gap-3 py-3">
                  <span className="truncate font-medium">{t.name}</span>
                  <span className="shrink-0 text-[15px] text-accent">열기</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {session && (
        <section className="mt-12 border-t border-line pt-4 text-[15px] text-ink-2">
          <p>
            {session.user.display_name}님으로 로그인했어요 <span className="text-ink-3">({session.user.email})</span>
          </p>
          <button type="button" onClick={async () => (await getApi()).logout()} className="-ml-1 min-h-11 px-1 font-semibold text-accent">
            로그아웃
          </button>
        </section>
      )}

      {isFakeApi && <p className="mt-8 text-[13px] text-ink-3">지금은 서버 없이 이 브라우저 안에서만 동작하는 체험 모드예요.</p>}

      <BottomBar>
        {session ? (
          <Link href="/new" className={`${primaryLink} w-full`}>
            {firstTrip ? "첫 여행 만들기" : "새 여행 만들기"}
          </Link>
        ) : (
          <div className="flex gap-2">
            <Link href="/new" className={`${primaryLink} flex-[2]`}>
              새 여행 만들기
            </Link>
            <Link href="/login" onClick={rememberReturn} className={`${secondaryLink} flex-1`}>
              로그인
            </Link>
          </div>
        )}
      </BottomBar>
    </main>
  );
}
