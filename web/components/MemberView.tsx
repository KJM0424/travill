"use client";

import { useState, useSyncExternalStore } from "react";
import { CATEGORY_LABEL, dayLabel, timeLabel, won } from "@/lib/format";
import { loadMe, saveMe, subscribeLocal } from "@/lib/local";
import type { TripCtx } from "./TripScreen";
import { Button, CopyButton, Empty, Loading } from "./ui";

export default function MemberView({ ctx }: { ctx: TripCtx }) {
  const { view, tripId } = ctx;
  // 서버 렌더에서는 undefined라 아직 모르는 상태로 둔다.
  const saved = useSyncExternalStore(subscribeLocal, () => loadMe(tripId), () => undefined);
  const me = saved === undefined ? undefined : saved && view.members.some((m) => m.id === saved) ? saved : null;

  function choose(id: string | null) {
    saveMe(tripId, id);
  }

  if (me === undefined) return <Loading />;
  if (me === null) {
    return (
      <section className="pt-8">
        <h2 className="text-lg font-bold">누구신가요?</h2>
        <p className="mt-1 text-sm text-neutral-600">이름을 고르면 내 몫을 보여 드려요. 이 브라우저가 기억해요.</p>
        <ul className="mt-4 flex flex-col gap-2">
          {view.members.map((m) => (
            <li key={m.id}>
              <Button variant="secondary" className="w-full" onClick={() => choose(m.id)}>
                {m.name}
              </Button>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  return <MyPage ctx={ctx} me={me} onChangeMe={() => choose(null)} />;
}

function MyPage({ ctx, me, onChangeMe }: { ctx: TripCtx; me: string; onChangeMe: () => void }) {
  const { view, tripId, token, run, toast } = ctx;
  const [busy, setBusy] = useState<string | null>(null);
  const name = new Map(view.members.map((m) => [m.id, m.name]));
  const balance = view.balances.find((b) => b.member_id === me);
  const finalized = view.trip.status === "finalized";
  const myTransfers = view.transfers.filter((t) => t.from_member_id === me);
  const incoming = view.transfers.filter((t) => t.to_member_id === me);
  const payout = view.trip.payout;

  async function act(key: string, fn: Parameters<TripCtx["run"]>[0]) {
    setBusy(key);
    await run(fn);
    setBusy(null);
  }

  const active = view.expenses.filter((e) => !e.excluded);
  const groups = new Map<string, typeof active>();
  for (const e of active) {
    const day = e.paid_at ? e.paid_at.slice(0, 10) : "";
    groups.set(day, [...(groups.get(day) ?? []), e]);
  }

  return (
    <div className="flex flex-col gap-6 pt-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-neutral-600">
          <span className="font-semibold text-foreground">{name.get(me)}</span>님으로 보고 있어요
        </p>
        <button type="button" onClick={onChangeMe} className="min-h-12 px-2 text-sm text-accent">
          이름 바꾸기
        </button>
      </div>

      {balance && (
        <section className="rounded-xl bg-accent-soft p-5">
          <p className="text-sm text-accent">{finalized ? "확정된 내 몫" : "지금까지 내 몫 (확정 전)"}</p>
          <p className="mt-1 text-3xl font-bold tabular-nums">{won(balance.owed)}</p>
          <p className="mt-2 text-sm text-neutral-600">
            내가 낸 돈 {won(balance.paid)} ·{" "}
            {balance.diff < 0 ? `보낼 돈 ${won(-balance.diff)}` : balance.diff > 0 ? `받을 돈 ${won(balance.diff)}` : "주고받을 돈 없음"}
          </p>
        </section>
      )}

      {finalized && (
        <section>
          <h2 className="text-lg font-bold">내가 보낼 돈</h2>
          {myTransfers.length === 0 ? (
            <div className="mt-2">
              <Empty title="보낼 돈이 없어요">
                {incoming.length > 0 ? `받을 돈이 ${won(incoming.reduce((s, t) => s + t.amount, 0))} 있어요.` : "정산이 끝났어요."}
              </Empty>
            </div>
          ) : (
            <ul className="mt-2 flex flex-col gap-3">
              {myTransfers.map((t) => {
                const toLeader = t.to_member_id === view.trip.leader_member_id;
                const account = toLeader && payout?.bank && payout.account_number ? `${payout.bank} ${payout.account_number}` : null;
                return (
                  <li key={t.id ?? t.to_member_id} className="rounded-xl border border-neutral-200 p-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <p>
                        <span className="font-semibold">{name.get(t.to_member_id)}</span>님께
                      </p>
                      <p className="text-xl font-bold tabular-nums">{won(t.amount)}</p>
                    </div>
                    {account ? (
                      <p className="mt-1 text-sm text-neutral-600">
                        {account}
                        {payout?.account_holder && ` (예금주 ${payout.account_holder})`}
                      </p>
                    ) : (
                      <p className="mt-1 text-sm text-neutral-500">받는 분께 계좌를 확인해 주세요.</p>
                    )}
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      {account && <CopyButton text={account} label="계좌 복사" toast={toast} />}
                      <CopyButton text={t.message} label="메시지 복사" toast={toast} className={account ? "" : "col-span-2"} />
                    </div>
                    {t.id && (
                      <Button
                        className="mt-2 w-full"
                        variant={t.sent_at ? "secondary" : "primary"}
                        busy={busy === t.id}
                        onClick={() => act(t.id!, (api) => api.markSent(tripId, token, t.id!, !t.sent_at))}
                      >
                        {t.sent_at ? "보냈어요 (취소하기)" : "보냈어요"}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section>
        <h2 className="text-lg font-bold">결제 내역</h2>
        <p className="mt-1 text-sm text-neutral-600">
          {finalized ? "정산이 확정되어 더 바꿀 수 없어요." : "내가 함께하지 않은 결제는 '빠졌어요'를 눌러 주세요."}
        </p>
        {active.length === 0 ? (
          <div className="mt-2">
            <Empty title="아직 결제가 없어요">총무가 영수증을 올리면 여기에 보여요.</Empty>
          </div>
        ) : (
          [...groups.entries()].map(([day, items]) => (
            <div key={day || "none"} className="mt-4">
              <h3 className="mb-2 text-sm font-semibold text-neutral-500">{day ? dayLabel(day) : "날짜 모름"}</h3>
              <ul className="flex flex-col gap-2">
                {items.map((e) => {
                  const joined = e.participant_ids.includes(me);
                  const share = joined ? Math.floor(e.amount / e.participant_ids.length) : 0;
                  return (
                    <li key={e.id} className={`rounded-xl border p-4 ${joined ? "border-neutral-200" : "border-neutral-200 bg-neutral-50"}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className={`truncate font-semibold ${joined ? "" : "text-neutral-400"}`}>{e.merchant_name}</p>
                          <p className="mt-0.5 text-xs text-neutral-500">
                            {[timeLabel(e.paid_at, e.time_known), CATEGORY_LABEL[e.category], `${name.get(e.payer_member_id)} 결제`, `${e.participant_ids.length}명`]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="font-bold tabular-nums">{won(e.amount)}</p>
                          <p className="text-xs text-neutral-500">{joined ? `내 몫 약 ${won(share)}` : "빠짐"}</p>
                        </div>
                      </div>
                      {!finalized && (
                        <Button
                          variant={joined ? "secondary" : "ghost"}
                          className="mt-3 w-full"
                          busy={busy === e.id}
                          onClick={() => act(e.id, (api) => api.setParticipation(tripId, token, e.id, me, !joined))}
                        >
                          {joined ? "빠졌어요" : "함께했어요"}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
