"use client";

import { useState } from "react";
import { findSavedTrip } from "@/lib/local";
import { tripUrl, won } from "@/lib/format";
import type { TripCtx } from "./TripScreen";
import { Button, CopyButton, Empty } from "./ui";
import ExpensesTab from "./ExpensesTab";

const TABS = [
  { key: "expenses", label: "결제 내역" },
  { key: "settle", label: "정산" },
  { key: "share", label: "공유" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default function AdminView({ ctx }: { ctx: TripCtx }) {
  const [tab, setTab] = useState<Tab>("expenses");
  return (
    <>
      <nav role="tablist" className="sticky top-0 z-10 -mx-4 mt-4 flex border-b border-neutral-200 bg-white px-4">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`min-h-12 flex-1 border-b-2 text-[15px] font-semibold ${
              tab === t.key ? "border-accent text-accent" : "border-transparent text-neutral-500"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>
      <div className="pt-5">
        {tab === "expenses" && <ExpensesTab ctx={ctx} />}
        {tab === "settle" && <SettleTab ctx={ctx} />}
        {tab === "share" && <ShareTab ctx={ctx} />}
      </div>
    </>
  );
}

function SettleTab({ ctx }: { ctx: TripCtx }) {
  const { view, tripId, token, run } = ctx;
  const [busy, setBusy] = useState<string | null>(null);
  const name = new Map(view.members.map((m) => [m.id, m.name]));
  const finalized = view.trip.status === "finalized";

  async function act(key: string, fn: Parameters<TripCtx["run"]>[0]) {
    setBusy(key);
    await run(fn);
    setBusy(null);
  }

  return (
    <div className="flex flex-col gap-6">
      {!finalized && view.readiness_errors.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">아직 정산할 수 없어요</p>
          <ul className="mt-2 list-disc pl-5">
            {view.readiness_errors.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      <section>
        <h2 className="text-lg font-bold">사람별 금액</h2>
        <div className="mt-2 overflow-hidden rounded-xl border border-neutral-200">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-neutral-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">이름</th>
                <th className="px-2 py-2 text-right font-medium">낸 돈</th>
                <th className="px-2 py-2 text-right font-medium">부담</th>
                <th className="px-3 py-2 text-right font-medium">차액</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {view.balances.map((b) => (
                <tr key={b.member_id}>
                  <td className="px-3 py-3 font-medium">{name.get(b.member_id)}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{won(b.paid)}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{won(b.owed)}</td>
                  <td
                    className={`px-3 py-3 text-right font-semibold tabular-nums ${
                      b.diff > 0 ? "text-accent" : b.diff < 0 ? "text-red-700" : ""
                    }`}
                  >
                    {b.diff > 0 ? "+" : ""}
                    {won(b.diff)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="text-lg font-bold">{finalized ? "보낼 돈" : "보낼 돈 미리 보기"}</h2>
        {view.transfers.length === 0 ? (
          <div className="mt-2">
            <Empty title="주고받을 돈이 없어요">결제를 넣으면 여기에 보낼 돈이 나와요.</Empty>
          </div>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {view.transfers.map((t, i) => (
              <li key={t.id ?? i} className="rounded-xl border border-neutral-200 p-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="min-w-0">
                    <span className="font-semibold">{name.get(t.from_member_id)}</span>
                    <span className="text-neutral-500"> → </span>
                    <span className="font-semibold">{name.get(t.to_member_id)}</span>
                  </p>
                  <p className="shrink-0 font-bold tabular-nums">{won(t.amount)}</p>
                </div>
                {finalized && t.id && (
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <span className={`text-sm ${t.sent_at ? "font-semibold text-accent" : "text-neutral-500"}`}>
                      {t.sent_at ? "보냈어요" : "아직 안 보냈어요"}
                    </span>
                    <Button
                      variant={t.sent_at ? "secondary" : "ghost"}
                      busy={busy === t.id}
                      onClick={() => act(t.id!, (api) => api.markSent(tripId, token, t.id!, !t.sent_at))}
                    >
                      {t.sent_at ? "완료 취소" : "완료로 표시"}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {finalized ? (
        <Button variant="danger" busy={busy === "reopen"} onClick={() => act("reopen", (api) => api.reopen(tripId, token))}>
          확정 취소
        </Button>
      ) : (
        <div>
          <Button
            className="w-full"
            busy={busy === "finalize"}
            disabled={view.readiness_errors.length > 0}
            onClick={() => act("finalize", (api) => api.finalize(tripId, token))}
          >
            정산 확정하기
          </Button>
          <p className="mt-2 text-center text-xs text-neutral-500">확정하면 친구들이 보낼 돈과 계좌를 볼 수 있어요.</p>
        </div>
      )}
    </div>
  );
}

function ShareTab({ ctx }: { ctx: TripCtx }) {
  const { tripId, token, toast } = ctx;
  const saved = typeof window === "undefined" ? undefined : findSavedTrip(tripId);
  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-xl border border-neutral-200 p-4">
        <h2 className="text-lg font-bold">친구용 링크</h2>
        <p className="mt-1 text-sm text-neutral-600">
          일행에게 보내 주세요. 친구는 자기 이름을 고르고 빠진 결제를 표시할 수 있어요.
        </p>
        {saved?.share_token ? (
          <CopyButton className="mt-4 w-full" variant="primary" text={tripUrl(tripId, saved.share_token)} label="친구용 링크 복사" toast={toast} />
        ) : (
          <p className="mt-4 rounded-lg bg-neutral-50 p-3 text-sm text-neutral-600">
            친구용 링크는 여행을 만든 브라우저에서만 볼 수 있어요.
          </p>
        )}
      </section>
      <section className="rounded-xl border border-neutral-200 p-4">
        <h2 className="text-lg font-bold">총무용 링크</h2>
        <p className="mt-1 text-sm text-red-700">이 주소를 잃어버리면 다시 들어올 수 없어요. 나만 볼 수 있는 곳에 보관해 주세요.</p>
        <CopyButton className="mt-4 w-full" text={tripUrl(tripId, token)} label="총무용 링크 복사" toast={toast} />
      </section>
    </div>
  );
}
