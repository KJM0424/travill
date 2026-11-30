"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useSyncExternalStore } from "react";
import { ApiError, getApi, isFakeApi } from "@/lib/api";
import { savedTrips, savedTripsRaw, saveTrip, subscribeLocal } from "@/lib/local";
import { Button, ErrorBox } from "@/components/ui";

export default function Home() {
  const router = useRouter();
  const raw = useSyncExternalStore(subscribeLocal, savedTripsRaw, () => "[]");
  const trips = useMemo(() => savedTrips(raw), [raw]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openDemo() {
    setBusy(true);
    setError(null);
    try {
      const api = await getApi();
      const res = await api.createDemoTrip();
      saveTrip({ ...res, name: "예시 여행" });
      router.push(`/t/${res.trip_id}?k=${encodeURIComponent(res.admin_token)}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "예시 여행을 열지 못했어요.");
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col pt-16">
      <p className="text-sm font-semibold tracking-wide text-accent">Travill</p>
      <h1 className="mt-2 text-[28px] font-bold leading-tight">
        영수증은 AI가 읽고,
        <br />
        정산은 링크 하나로 함께 봐요
      </h1>
      <p className="mt-3 text-neutral-600">총무가 영수증을 올리면 일행이 각자 자기 몫을 확인하고 보낼 수 있어요.</p>

      <div className="mt-10 flex flex-col gap-3">
        <Link
          href="/new"
          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-accent px-4 text-[15px] font-semibold text-white"
        >
          새 여행 만들기
        </Link>
        <Button variant="secondary" busy={busy} onClick={openDemo}>
          예시 여행으로 둘러보기
        </Button>
        {error && <ErrorBox message={error} />}
      </div>

      {trips.length > 0 && (
        <section className="mt-12">
          <h2 className="text-sm font-semibold text-neutral-500">이어서 하기</h2>
          <ul className="mt-2 divide-y divide-neutral-200 rounded-xl border border-neutral-200">
            {trips.map((t) => (
              <li key={t.trip_id}>
                <Link
                  href={`/t/${t.trip_id}?k=${encodeURIComponent(t.admin_token)}`}
                  className="flex min-h-14 items-center justify-between px-4 py-3"
                >
                  <span className="truncate font-medium">{t.name}</span>
                  <span className="shrink-0 pl-3 text-sm text-accent">총무로 열기</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {isFakeApi && (
        <p className="mt-auto pt-12 text-center text-xs text-neutral-400">
          서버 없이 이 브라우저 안에서만 동작하는 체험 모드예요.
        </p>
      )}
    </main>
  );
}
