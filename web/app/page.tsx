"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ApiError, getApi, isFakeApi } from "@/lib/api";
import { tripPath } from "@/lib/link";
import { savedTrips, savedTripsRaw, saveTrip, subscribeLocal } from "@/lib/local";
import { BottomBar, Button, ErrorBox } from "@/components/ui";
import AccountBadge from "@/components/AccountBadge";
import MyHome from "@/components/MyHome";
import { rememberReturn, useMe } from "@/lib/account";

const STEPS = [
  ["영수증 올리기", "총무가 사진을 올리면 AI가 가게, 시각, 금액을 읽어요."],
  ["링크 공유", "일행은 링크로 들어와 자기가 빠진 결제만 표시해요."],
  ["각자 보내기", "정산을 확정하면 누가 누구에게 얼마를 보낼지 나와요."],
] as const;

export default function Home() {
  const router = useRouter();
  const raw = useSyncExternalStore(subscribeLocal, savedTripsRaw, () => "[]");
  const trips = useMemo(() => savedTrips(raw), [raw]);
  const { session, me, reload } = useMe();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // 무료 서버가 잠들어 있으면 첫 요청이 느리므로 첫 화면에서 미리 깨운다.
    getApi().then((api) => api.wake());
  }, []);

  async function openDemo() {
    setBusy(true);
    setError(null);
    try {
      const api = await getApi();
      const res = await api.createDemoTrip();
      saveTrip({ ...res, name: "예시 여행", demo: true });
      router.push(tripPath(res.trip_id, res.admin_token));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "예시 여행을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      setBusy(false);
    }
  }

  return (
    <main className="px-5 pt-3">
      <div className="flex items-center justify-between">
        <p className="text-[15px] font-bold text-accent">Travill</p>
        <AccountBadge />
      </div>
      {session && <MyHome me={me} onRead={reload} />}

      <h1 className={`${session ? "mt-12 text-[19px]" : "mt-8 text-[24px]"} font-bold leading-[1.4]`}>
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

      {trips.length > 0 && (
        <section className="mt-10">
          <h2 className="text-[15px] font-semibold text-ink-2">이어서 하기</h2>
          <ul className="mt-2 border-t border-line">
            {trips.map((t) => (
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

      {session ? (
        <section className="mt-10 border-t border-line pt-4 text-[15px] text-ink-2">
          <p>
            {session.user.display_name}님으로 로그인했어요 <span className="text-ink-3">({session.user.email})</span>
          </p>
          <button
            type="button"
            onClick={async () => (await getApi()).logout()}
            className="-ml-1 min-h-11 px-1 font-semibold text-accent"
          >
            로그아웃
          </button>
        </section>
      ) : (
        <p className="mt-10 text-[15px] text-ink-2">
          로그인하면 여행이 계정에 남아요.{" "}
          <Link href="/signup" onClick={rememberReturn} className="font-semibold text-accent">
            가입하기
          </Link>
        </p>
      )}

      {isFakeApi && (
        <p className="mt-10 text-[13px] text-ink-3">지금은 서버 없이 이 브라우저 안에서만 동작하는 체험 모드예요.</p>
      )}

      <BottomBar>
        {error && (
          <div className="mb-3">
            <ErrorBox message={error} />
          </div>
        )}
        <div className="flex flex-col gap-2">
          <Link
            href="/new"
            className="inline-flex min-h-12 items-center justify-center rounded-xl bg-accent px-4 font-semibold text-white active:bg-accent-press"
          >
            새 여행 만들기
          </Link>
          <Button variant="plain" busy={busy} onClick={openDemo}>
            예시 여행으로 둘러보기
          </Button>
        </div>
      </BottomBar>
    </main>
  );
}
