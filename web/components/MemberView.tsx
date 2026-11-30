"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { Expense, Payout } from "@/lib/api";
import SendTransfer from "./SendTransfer";
import PayoutForm from "./PayoutForm";
import { dayLabel, tripUrl, won } from "@/lib/format";
import { loadMe, saveMe, subscribeLocal } from "@/lib/local";
import type { TripCtx } from "./TripScreen";
import { Button, CopyButton, Empty, Loading, Notice, Sheet, Tag } from "./ui";
import LoginHint from "./LoginHint";
import { useSession } from "@/lib/account";
import { useIsTouch } from "@/lib/device";

export default function MemberView({ ctx }: { ctx: TripCtx }) {
  const { view, tripId, token, run, toast } = ctx;
  const session = useSession();
  // 서버 렌더에서는 undefined라 아직 모르는 상태로 둔다.
  const saved = useSyncExternalStore(subscribeLocal, () => loadMe(tripId), () => undefined);
  // 계정에 묶인 일행이 있으면 그 이름이 먼저다.
  const me =
    saved === undefined
      ? undefined
      : (view.my_member_id ?? (saved && view.members.some((m) => m.id === saved) ? saved : null));

  async function choose(id: string) {
    saveMe(tripId, id);
    // 로그인한 채 친구 링크로 들어왔으면 고른 이름을 내 계정에 묶는다.
    if (session && token && view.my_member_id !== id) {
      const ok = await run((api) => api.claim(tripId, token, id));
      if (ok) toast("이 여행을 내 계정에 저장했어요");
    }
  }

  if (me === undefined) return <Loading />;
  if (me === null) {
    return (
      <section className="px-5 pt-8">
        <h2 className="text-[20px] font-bold">누구신가요?</h2>
        <p className="mt-1 text-[15px] text-ink-2">이름을 고르면 내 몫만 모아서 보여 드려요. 이 브라우저가 기억해요.</p>
        <ul className="mt-5 border-t border-line">
          {view.members.map((m) => (
            <li key={m.id} className="border-b border-line">
              <button
                type="button"
                onClick={() => choose(m.id)}
                className="flex min-h-14 w-full items-center justify-between gap-3 text-left text-[17px] font-medium active:bg-surface"
              >
                <span className="min-w-0">
                  {m.name}
                  {m.id === view.trip.leader_member_id && (
                    <>
                      <span className="sr-only">, </span>
                      <span className="ml-1.5 text-[13px] font-normal text-ink-3">총무</span>
                    </>
                  )}
                </span>
                <span className="shrink-0 text-[15px] font-normal text-accent">{m.linked ? "연결됨" : "고르기"}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  return (
    <>
      <MyPage ctx={ctx} me={me} onChangeMe={view.my_member_id ? undefined : () => saveMe(tripId, null)} />
      {!session && token && (
        <div className="px-5 pb-8">
          <LoginHint />
        </div>
      )}
    </>
  );
}

function MyPage({ ctx, me, onChangeMe }: { ctx: TripCtx; me: string; onChangeMe?: () => void }) {
  const { view, tripId, token, run, toast } = ctx;
  const [busy, setBusy] = useState<string | null>(null);
  // 토스 송금 주소는 폰에서만 열린다(docs/design-accounts.md 4장).
  const touch = useIsTouch();
  const name = new Map(view.members.map((m) => [m.id, m.name]));
  const balance = view.balances.find((b) => b.member_id === me);
  const finalized = view.trip.status === "finalized";
  const outgoing = view.transfers.filter((t) => t.from_member_id === me);
  const incoming = view.transfers.filter((t) => t.to_member_id === me);
  const payout = view.trip.payout;

  const active = view.expenses.filter((e) => !e.excluded);
  const mine = active.filter((e) => e.participant_ids.includes(me));
  const notMine = active.filter((e) => !e.participant_ids.includes(me));

  async function setJoined(e: Expense, joined: boolean) {
    if (busy) return;
    setBusy(e.id);
    const ok = await run((api) => api.setParticipation(tripId, token, e.id, me, joined));
    setBusy(null);
    if (ok && !joined) {
      toast(`${e.merchant_name}에서 빠졌어요`, {
        label: "되돌리기",
        onClick: () => run((api) => api.setParticipation(tripId, token, e.id, me, true)),
      });
    } else if (ok) {
      toast(`${e.merchant_name}에 함께했어요`);
    }
  }

  async function markSent(id: string, sent: boolean) {
    if (busy) return;
    setBusy(id);
    const ok = await run((api) => api.markSent(tripId, token, id, sent));
    setBusy(null);
    if (ok) toast(sent ? "보냈다고 표시했어요" : "표시를 지웠어요");
  }

  // 첫 화면의 "바로 가기"(?focus=send)로 왔으면 보내기 행으로 내려간다.
  useEffect(() => {
    if (!window.location.search.includes("focus=send")) return;
    const timer = setTimeout(() => document.getElementById("send")?.scrollIntoView({ block: "start" }), 300);
    return () => clearTimeout(timer);
  }, []);

  const sendTotal = outgoing.reduce((s, t) => s + t.amount, 0);
  const receiveTotal = incoming.reduce((s, t) => s + t.amount, 0);
  let label: string;
  let amount: number;
  let detail: string;
  if (finalized) {
    if (sendTotal > 0) {
      label = "내가 보낼 돈";
      amount = sendTotal;
      detail = outgoing.map((t) => `${name.get(t.to_member_id)}님께 ${won(t.amount)}`).join(", ");
    } else if (receiveTotal > 0) {
      label = "내가 받을 돈";
      amount = receiveTotal;
      detail = incoming.map((t) => `${name.get(t.from_member_id)}님이 ${won(t.amount)}`).join(", ");
    } else {
      label = "주고받을 돈이 없어요";
      amount = 0;
      detail = "내가 쓴 만큼 이미 냈어요.";
    }
  } else {
    const diff = balance?.diff ?? 0;
    label = diff < 0 ? "지금 기준 내가 보낼 돈" : diff > 0 ? "지금 기준 내가 받을 돈" : "지금 기준 주고받을 돈";
    amount = Math.abs(diff);
    detail = "총무가 정산을 확정하면 금액이 정해져요.";
  }

  return (
    <div className="px-5 pt-6">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-[15px] text-ink-2">
          <span className="font-semibold text-ink">{name.get(me)}</span>님의 정산
        </p>
        {onChangeMe && (
          <button type="button" onClick={onChangeMe} className="-mr-2 min-h-11 shrink-0 px-2 text-[15px] text-accent">
            이름 바꾸기
          </button>
        )}
      </div>

      <MyPayout ctx={ctx} me={me} receiving={balance?.diff ?? 0} />

      <section className="mt-4 border-b border-line pb-6">
        <p className="text-[15px] text-ink-2">{label}</p>
        <p className="mt-1 text-[34px] font-bold leading-tight tabular-nums">{won(amount)}</p>
        <p className="mt-1 text-[15px] text-ink-3">{detail}</p>
        {balance && (
          <p className="mt-3 text-[14px] tabular-nums text-ink-3">
            내가 낸 돈 {won(balance.paid)}, 내 몫 {won(balance.owed)}
          </p>
        )}
      </section>

      {finalized && outgoing.length > 0 && (
        <section id="send" className="mt-6 scroll-mt-4">
          <h2 className="text-[17px] font-bold">보내기</h2>
          <ul className="mt-2">
            {outgoing.map((t) => {
              // 서버가 송금별 계좌(pay)를 주면 버튼 한 번으로 보내는 행을, 아니면 예전 행을 쓴다.
              if (t.pay !== undefined) return <SendTransfer key={t.id ?? t.to_member_id} ctx={ctx} t={t} friendUrl={token ? tripUrl(tripId, token) : null} />;
              const toLeader = t.to_member_id === view.trip.leader_member_id;
              const account = toLeader && payout?.bank && payout.account_number ? `${payout.bank} ${payout.account_number}` : null;
              return (
                <li key={t.id ?? t.to_member_id} className="border-b border-line py-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-[17px] font-semibold">{name.get(t.to_member_id)}님께</p>
                    <p className="text-[20px] font-bold tabular-nums">{won(t.amount)}</p>
                  </div>
                  <p className="mt-0.5 text-[15px] text-ink-2">
                    {account ? (
                      <>
                        {account}
                        {payout?.account_holder && <span className="text-ink-3"> 예금주 {payout.account_holder}</span>}
                      </>
                    ) : (
                      "받는 분께 계좌를 물어봐 주세요."
                    )}
                  </p>
                  {t.pay_links?.toss_me && !t.sent_at && (
                    <>
                      <a
                        href={t.pay_links.toss_me}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 flex min-h-12 w-full items-center justify-center rounded-xl bg-accent px-4 font-semibold text-white active:bg-accent-press"
                      >
                        토스로 보내기
                      </a>
                      <div className="mt-1 flex items-center justify-between gap-3">
                        <p className="text-[14px] text-ink-2">
                          보낼 금액 <span className="font-semibold tabular-nums text-ink">{won(t.amount)}</span>
                        </p>
                        <CopyButton
                          variant="plain"
                          className="min-h-11 px-2 text-[14px]"
                          text={String(t.amount)}
                          label="금액 복사"
                          done="금액을 복사했어요. 토스에 붙여 넣어 주세요."
                          toast={toast}
                        />
                      </div>
                    </>
                  )}
                  {!t.pay_links?.toss_me && touch && t.pay_links?.toss && !t.sent_at && (
                    <>
                      <a
                        href={t.pay_links.toss}
                        className="mt-3 flex min-h-12 w-full items-center justify-center rounded-xl bg-accent px-4 font-semibold text-white active:bg-accent-press"
                      >
                        토스로 보내기
                      </a>
                      <p className="mt-1 text-[13px] text-ink-3">토스가 열리지 않으면 계좌를 복사해 주세요.</p>
                    </>
                  )}
                  <div className="mt-3 flex gap-2">
                    {account && <CopyButton className="flex-1" text={account} label="계좌 복사" done="계좌번호를 복사했어요" toast={toast} />}
                    <CopyButton className="flex-1" text={t.message} label="메시지 복사" done="송금 메시지를 복사했어요" toast={toast} />
                  </div>
                  {t.id &&
                    (t.sent_at ? (
                      <div className="mt-3 flex min-h-12 items-center justify-between rounded-xl bg-ok-soft px-4">
                        <span className="font-semibold text-ok">보냈어요</span>
                        <button
                          type="button"
                          disabled={busy === t.id}
                          onClick={() => markSent(t.id!, false)}
                          className="-mr-2 min-h-11 px-2 text-[15px] text-ok underline underline-offset-2"
                        >
                          표시 지우기
                        </button>
                      </div>
                    ) : (
                      <Button
                        variant={t.pay_links?.toss_me || (touch && t.pay_links?.toss) ? "secondary" : "primary"}
                        className="mt-2 w-full"
                        busy={busy === t.id}
                        onClick={() => markSent(t.id!, true)}
                      >
                        보냈어요
                      </Button>
                    ))}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {finalized && incoming.length > 0 && (
        <section className="mt-6">
          <h2 className="text-[17px] font-bold">받기</h2>
          <ul className="mt-2">
            {incoming.map((t) => (
              <li key={t.id ?? t.from_member_id} className="flex items-center justify-between gap-3 border-b border-line py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{name.get(t.from_member_id)}님이</p>
                  <Tag tone={t.sent_at ? "ok" : "info"}>{t.sent_at ? "보냈어요" : "기다리는 중"}</Tag>
                </div>
                <p className="shrink-0 font-bold tabular-nums">{won(t.amount)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8">
        <h2 className="text-[17px] font-bold">내가 함께한 결제 {mine.length}건</h2>
        <p className="mt-0.5 text-[15px] text-ink-2">
          {finalized ? "정산이 확정되어 더 바꿀 수 없어요." : "함께하지 않은 결제가 있으면 '빠졌어요'를 눌러 주세요."}
        </p>
        {mine.length === 0 ? (
          <Empty title={active.length === 0 ? "아직 결제가 없어요" : "내가 함께한 결제가 없어요"}>
            {active.length === 0 ? "총무가 영수증을 올리면 여기에 보여요." : "아래에서 함께한 결제를 골라 주세요."}
          </Empty>
        ) : (
          <ExpenseList view={view} items={mine} me={me} finalized={finalized} busy={busy} actionLabel="빠졌어요" onAction={(e) => setJoined(e, false)} />
        )}
      </section>

      {notMine.length > 0 && (
        <section className="mt-8">
          <h2 className="text-[17px] font-bold">내가 빠진 결제 {notMine.length}건</h2>
          <ExpenseList view={view} items={notMine} me={me} finalized={finalized} busy={busy} actionLabel="함께했어요" onAction={(e) => setJoined(e, true)} />
        </section>
      )}

      {!finalized && (
        <Notice className="mt-8">총무가 정산을 확정하면 보낼 돈과 계좌가 이 화면에 나와요.</Notice>
      )}
      <div className="h-24" aria-hidden />
    </div>
  );
}

function ExpenseList({
  view,
  items,
  me,
  finalized,
  busy,
  actionLabel,
  onAction,
}: {
  view: TripCtx["view"];
  items: Expense[];
  me: string;
  finalized: boolean;
  busy: string | null;
  actionLabel: string;
  onAction: (e: Expense) => void;
}) {
  const name = new Map(view.members.map((m) => [m.id, m.name]));
  return (
    <ul className="mt-2 border-t border-line">
      {items.map((e) => {
        const joined = e.participant_ids.includes(me);
        const share = Math.floor(e.amount / Math.max(1, e.participant_ids.length));
        return (
          <li key={e.id} className="flex items-start gap-3 border-b border-line py-3">
            <div className="min-w-0 flex-1">
              <p className={`truncate font-medium ${joined ? "" : "text-ink-3"}`}>{e.merchant_name}</p>
              <p className="mt-0.5 text-[14px] text-ink-3">
                {e.paid_at ? dayLabel(e.paid_at.slice(0, 10)) : "날짜 모름"}, {name.get(e.payer_member_id)} 결제, {e.participant_ids.length}명
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="font-semibold tabular-nums">{won(e.amount)}</p>
              {joined && <p className="text-[13px] tabular-nums text-ink-3">내 몫 약 {won(share)}</p>}
              {!finalized && (
                <button
                  type="button"
                  disabled={busy === e.id}
                  onClick={() => onAction(e)}
                  aria-label={`${e.merchant_name}에서 ${actionLabel}`}
                  className={`mt-2 min-h-11 rounded-lg border px-3 text-[14px] font-semibold disabled:text-ink-3 ${joined ? "border-line text-ink-2" : "border-accent/40 text-accent"}`}
                >
                  {actionLabel}
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** 받을 돈이 있는데 계좌가 없으면 맨 위에서 받는다. 넣은 뒤에는 한 줄과 고치기. */
function MyPayout({ ctx, me, receiving }: { ctx: TripCtx; me: string; receiving: number }) {
  const { view, tripId, token, runForSheet, toast } = ctx;
  const session = useSession();
  const [editing, setEditing] = useState(false);
  const member = view.members.find((m) => m.id === me);
  // 서버가 사람별 계좌를 아직 주지 않으면(undefined) 이 구역을 그리지 않는다.
  if (!member || member.payout === undefined) return null;
  const payout = member.payout;

  async function save(next: Payout) {
    const failed = await runForSheet((api) => api.setMemberPayout(tripId, token, me, next));
    if (!failed) {
      toast("받을 계좌를 저장했어요");
      setEditing(false);
    }
    return failed;
  }
  const note = session ? "다음 여행에도 이 계좌를 쓸게요." : undefined;

  if (!payout) {
    if (receiving <= 0) return null;
    return (
      <section className="mt-6 rounded-xl bg-accent-soft px-4 py-4" aria-labelledby="my-payout-title">
        <h2 id="my-payout-title" className="text-[17px] font-bold text-ink">
          받을 돈이 {won(receiving)} 있어요. 받을 계좌를 알려 주세요
        </h2>
        <div className="mt-4">
          <PayoutForm initial={null} submitLabel="받을 계좌 저장" onSave={save} note={note} />
        </div>
      </section>
    );
  }
  const tail = payout.account_number ? payout.account_number.replace(/\D/g, "").slice(-4) : null;
  return (
    <div className="mt-4 flex min-h-11 items-center justify-between gap-3 text-[15px]">
      <p className="text-ink-2">
        받을 계좌{" "}
        <span className="font-semibold text-ink">
          {tail ? `${payout.bank ?? ""} ${tail}`.trim() : `토스 @${payout.toss_id}`}
        </span>
      </p>
      <button type="button" onClick={() => setEditing(true)} className="-mr-2 min-h-11 px-2 font-semibold text-accent">
        고치기
      </button>
      {editing && (
        <Sheet title="받을 계좌 고치기" onClose={() => setEditing(false)}>
          <div className="pt-2 pb-2">
            <PayoutForm initial={payout} onSave={save} note={note} />
          </div>
        </Sheet>
      )}
    </div>
  );
}
