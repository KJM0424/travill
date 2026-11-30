"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { findSavedTrip, savedTripsRaw, saveTrip, subscribeLocal } from "@/lib/local";
import { ApiError, getApi, type Contact, type InviteTarget, type Payout } from "@/lib/api";
import { useSession } from "@/lib/account";
import { copyText, tripUrl, won } from "@/lib/format";
import { canShare, messageWithLink, shareOrCopy } from "@/lib/share";
import { hasPayout } from "@/lib/payout";
import SendTransfer from "./SendTransfer";
import PayoutForm from "./PayoutForm";
import type { TripCtx } from "./TripScreen";
import { BottomBar, Button, ConfirmSheet, Empty, Field, inputClass, Notice, Sheet, Skeleton, Tag } from "./ui";
import ExpensesTab from "./ExpensesTab";

const REMIND_COOLDOWN_MS = 10 * 60 * 1000;

const TABS = [
  { key: "expenses", label: "결제 내역" },
  { key: "settle", label: "정산" },
  { key: "share", label: "공유" },
] as const;
type Tab = (typeof TABS)[number]["key"];

function tabFromUrl(): Tab {
  const value = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((t) => t.key === value) ? (value as Tab) : "expenses";
}

/** 보던 탭을 주소의 ?tab=에 넣는다. 토큰이 든 #k= 프래그먼트는 그대로 둔다. */
function writeTabToUrl(tab: Tab) {
  const url = new URL(window.location.href);
  if (tab === "expenses") url.searchParams.delete("tab");
  else url.searchParams.set("tab", tab);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}

export default function AdminView({ ctx }: { ctx: TripCtx }) {
  // 총무 화면은 브라우저에서만 그려진다(토큰을 읽은 뒤). 새로고침해도 보던 탭을 연다.
  const [tab, setTabState] = useState<Tab>(tabFromUrl);
  const refs = useRef<Record<Tab, HTMLButtonElement | null>>({ expenses: null, settle: null, share: null });

  function setTab(next: Tab, focus = false) {
    setTabState(next);
    writeTabToUrl(next);
    if (focus) refs.current[next]?.focus();
  }

  // WAI-ARIA 탭: 왼쪽·오른쪽 화살표로 옮기고 Home/End로 처음과 끝으로 간다.
  function onKeyDown(e: React.KeyboardEvent) {
    const i = TABS.findIndex((t) => t.key === tab);
    const keys: Record<string, number> = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    const n = (keys[e.key] + TABS.length) % TABS.length;
    setTab(TABS[n].key, true);
  }

  return (
    <>
      <nav role="tablist" aria-label="총무 메뉴" onKeyDown={onKeyDown} className="sticky top-0 z-10 mt-4 flex border-b border-line bg-bg px-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[t.key] = el;
            }}
            id={`tab-${t.key}`}
            role="tab"
            type="button"
            aria-selected={tab === t.key}
            aria-controls={`panel-${t.key}`}
            tabIndex={tab === t.key ? 0 : -1}
            onClick={() => setTab(t.key)}
            className={`relative min-h-12 flex-1 text-[16px] font-semibold ${tab === t.key ? "text-ink" : "text-ink-2"}`}
          >
            {t.label}
            {tab === t.key && <span aria-hidden className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-ink" />}
          </button>
        ))}
      </nav>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "expenses" && <ExpensesTab ctx={ctx} />}
        {tab === "settle" && <SettleTab ctx={ctx} />}
        {tab === "share" && <ShareTab ctx={ctx} />}
      </div>
    </>
  );
}

function SettleTab({ ctx }: { ctx: TripCtx }) {
  const { view, tripId, token, run, toast } = ctx;
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"finalize" | "reopen" | null>(null);
  const name = new Map(view.members.map((m) => [m.id, m.name]));
  const finalized = view.trip.status === "finalized";
  const sentCount = view.transfers.filter((t) => t.sent_at).length;
  const linked = new Set(view.members.filter((m) => m.linked).map((m) => m.id));
  const [reminded, setReminded] = useState<Set<string>>(() => new Set());

  async function act(key: string, fn: Parameters<TripCtx["run"]>[0], done?: string) {
    if (busy) return;
    setBusy(key);
    const ok = await run(fn);
    setBusy(null);
    if (ok && done) toast(done);
    return ok;
  }

  // 친구 링크는 이 브라우저에 있을 때만 붙인다(다른 기기에서는 글만).
  const raw = useSyncExternalStore(subscribeLocal, savedTripsRaw, () => "[]");
  const shareToken = raw ? findSavedTrip(tripId)?.share_token : undefined;

  /** 계정이 없는 친구에게는 메시지로 송금을 부탁한다(공유 시트, 없으면 복사). */
  async function askByMessage(t: (typeof view.transfers)[number]) {
    const ask = `${name.get(t.from_member_id)}님, '${view.trip.name}' 정산에서 ${name.get(t.to_member_id)}에게 ${won(t.amount)}을 보내 주세요.`;
    const friendUrl = shareToken ? tripUrl(tripId, shareToken) : null;
    // 카카오톡에서는 https 주소만 눌리므로 토스 주소를 먼저 둔다.
    const pay = t.pay;
    const tossMe = pay?.toss_me ?? t.pay_links?.toss_me;
    // 메시지에는 받는 사람이 넣은 모양(하이픈 포함)으로 적는다.
    const number = view.members.find((m) => m.id === t.to_member_id)?.payout?.account_number ?? pay?.account_number;
    const account = number && `${pay?.bank ?? ""} ${number}`.trim() + (pay?.account_holder ? ` (${pay.account_holder})` : "");
    const text =
      account || tossMe
        ? [
            ask,
            ...(account ? [account] : []),
            ...(tossMe ? [`토스로 보내기: ${tossMe}`] : []),
            ...(friendUrl ? [`내역 보기: ${friendUrl}`] : []),
          ].join("\n")
        : messageWithLink(ask, friendUrl);
    const result = await shareOrCopy(text);
    if (result === "copied") toast("요청 메시지를 복사했어요. 카카오톡에 붙여 넣어 주세요.");
    if (result === "failed") toast("복사하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
  }

  /** 받을 계좌가 없는 사람에게 계좌를 넣어 달라고 부탁한다. */
  async function askAccount(memberId: string) {
    // 친구 링크가 이 기기에 없으면 링크 없이도 말이 되는 문장으로 보낸다.
    const text = shareToken
      ? messageWithLink(
          `${name.get(memberId)}님, '${view.trip.name}' 정산에서 받을 돈이 있어요. 아래 링크에서 받을 계좌를 넣어 주세요.`,
          tripUrl(tripId, shareToken),
        )
      : `${name.get(memberId)}님, '${view.trip.name}' 정산에서 받을 돈이 있어요. Travill 앱의 '${view.trip.name}'에서 받을 계좌를 넣어 주세요.`;
    const result = await shareOrCopy(text);
    if (result === "copied") toast("요청 메시지를 복사했어요. 카카오톡에 붙여 넣어 주세요.");
    if (result === "failed") toast("복사하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
  }
  // 서버가 송금별 계좌(pay)를 줄 때만: 받을 돈이 있는데 계좌가 없는 사람.
  const noAccount = [...new Set(view.transfers.filter((t) => t.pay === null).map((t) => t.to_member_id))];
  // 나(계정에 묶인 일행, 없으면 총무 토큰으로 들어온 총무 일행)가 보내는 송금은 재촉 대신 보내기 행으로 보인다.
  const myId = view.my_member_id ?? view.trip.leader_member_id;
  const leaderSends = finalized ? view.transfers.filter((t) => t.from_member_id === myId && t.pay !== undefined) : [];

  async function remind(id: string) {
    if (await act(`remind-${id}`, (api) => api.remind(tripId, token, id), "재촉 알림을 보냈어요")) {
      // 서버도 같은 송금은 10분에 한 번만 받으므로 그동안 버튼을 막아 둔다.
      setReminded((prev) => new Set(prev).add(id));
      setTimeout(
        () =>
          setReminded((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          }),
        REMIND_COOLDOWN_MS,
      );
    }
  }

  return (
    <div className="px-5 pt-6">
      {noAccount.length > 0 && (
        <Notice tone="warn" className="mb-6">
          <p className="font-semibold">받을 계좌가 없는 사람이 {noAccount.length}명 있어요</p>
          <ul className="mt-1">
            {noAccount.map((id) => (
              <li key={id} className="flex min-h-11 items-center justify-between gap-3">
                <span>{name.get(id)}</span>
                <button
                  type="button"
                  onClick={() => askAccount(id)}
                  aria-label={`${name.get(id)}에게 받을 계좌 요청 보내기`}
                  className="min-h-11 shrink-0 px-1 font-semibold underline underline-offset-2"
                >
                  요청 보내기
                </button>
              </li>
            ))}
          </ul>
        </Notice>
      )}

      {leaderSends.length > 0 && (
        <section className="mb-8" aria-labelledby="my-send-title">
          <h2 id="my-send-title" className="text-[17px] font-bold">
            내가 보낼 돈
          </h2>
          <ul className="mt-1">
            {leaderSends.map((t) => (
              <SendTransfer key={t.id ?? t.to_member_id} ctx={ctx} t={t} friendUrl={shareToken ? tripUrl(tripId, shareToken) : null} />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="transfers-title">
        <div className="flex items-baseline justify-between">
          <h2 id="transfers-title" className="text-[17px] font-bold">
            보낼 돈
          </h2>
          {finalized && view.transfers.length > 0 && (
            <span className="text-[15px] tabular-nums text-ink-2">
              {view.transfers.length}건 중 {sentCount}건 완료
            </span>
          )}
        </div>
        {finalized && view.transfers.length > 0 && (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-surface" aria-hidden>
            <div className="h-full bg-ok transition-all" style={{ width: `${(sentCount / view.transfers.length) * 100}%` }} />
          </div>
        )}
        {view.transfers.length === 0 ? (
          <Empty title="주고받을 돈이 없어요">
            {view.expenses.length === 0 ? "결제 내역 탭에서 결제를 넣어 주세요." : "모두 자기 몫만큼 냈어요."}
          </Empty>
        ) : (
          <ul className="mt-2">
            {view.transfers.map((t, i) => (
              <li key={t.id ?? i} className="border-b border-line py-3">
                <div className="flex min-h-11 items-center justify-between gap-4">
                  <p className="min-w-0 text-[17px] font-semibold">
                    {name.get(t.from_member_id)} <span className="font-normal text-ink-3">→</span> {name.get(t.to_member_id)}
                  </p>
                  <p className="shrink-0 text-[20px] font-bold tabular-nums">{won(t.amount)}</p>
                </div>
                {finalized && t.id && (
                  // 완료 표시(왼쪽)와 알리기(오른쪽)를 떨어뜨려 잘못 누르지 않게 한다.
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <div className="flex items-center gap-2 whitespace-nowrap">
                      <Tag tone={t.sent_at ? "ok" : "info"}>{t.sent_at ? "보냈어요" : "기다리는 중"}</Tag>
                      <button
                        type="button"
                        disabled={busy === t.id}
                        onClick={() =>
                          act(t.id!, (api) => api.markSent(tripId, token, t.id!, !t.sent_at), t.sent_at ? "표시를 지웠어요" : "보냈다고 표시했어요")
                        }
                        aria-label={
                          t.sent_at
                            ? `${name.get(t.from_member_id)}의 송금 표시 지우기`
                            : `${name.get(t.from_member_id)}의 송금을 보냈어요로 표시`
                        }
                        className="min-h-11 px-1 text-[14px] font-semibold text-accent disabled:text-ink-3"
                      >
                        {t.sent_at ? "표시 지우기" : "보냈어요로 표시"}
                      </button>
                    </div>
                    {!t.sent_at &&
                      t.from_member_id !== myId &&
                      (linked.has(t.from_member_id) ? (
                        <div className="ml-auto flex items-center gap-1 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => askByMessage(t)}
                            aria-label={`${name.get(t.from_member_id)}에게 메시지로 요청`}
                            className="min-h-11 px-2 text-[13px] text-ink-2 underline underline-offset-2"
                          >
                            메시지로 요청
                          </button>
                          <button
                            type="button"
                            disabled={busy === `remind-${t.id}` || reminded.has(t.id)}
                            onClick={() => remind(t.id!)}
                            aria-label={`${name.get(t.from_member_id)}에게 재촉하기`}
                            className="min-h-11 rounded-lg border border-line px-3 text-[14px] font-semibold text-accent disabled:text-ink-3"
                          >
                            {reminded.has(t.id) ? "알림을 보냈어요" : "재촉하기"}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => askByMessage(t)}
                          aria-label={`${name.get(t.from_member_id)}에게 메시지로 요청`}
                          className="ml-auto min-h-11 whitespace-nowrap rounded-lg border border-line px-3 text-[14px] font-semibold text-accent"
                        >
                          메시지로 요청
                        </button>
                      ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {!finalized && view.readiness_errors.length > 0 && (
        <Notice tone="warn" className="mt-6">
          <p className="font-semibold">아직 확정할 수 없어요</p>
          <ul className="mt-1 list-disc pl-5">
            {view.readiness_errors.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </Notice>
      )}

      <section aria-labelledby="balances-title" className="mt-10">
        <h2 id="balances-title" className="text-[17px] font-bold">
          사람별 금액
        </h2>
        <ul className="mt-2 border-t border-line">
          {view.balances.map((b) => (
            <li key={b.member_id} className="border-b border-line py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 font-semibold">{name.get(b.member_id)}</span>
                <span
                  className={`shrink-0 whitespace-nowrap text-[15px] font-semibold tabular-nums ${b.diff > 0 ? "text-accent" : b.diff < 0 ? "text-bad" : "text-ink-3"}`}
                >
                  {b.diff > 0 ? `받을 돈 ${won(b.diff)}` : b.diff < 0 ? `보낼 돈 ${won(-b.diff)}` : "주고받을 돈 없음"}
                </span>
              </div>
              <p className="mt-0.5 text-[14px] tabular-nums text-ink-3">
                낸 돈 {won(b.paid)}, 부담할 돈 {won(b.owed)}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <BottomBar>
        {finalized ? (
          <Button
            variant="secondary"
            className="w-full"
            busy={busy === "reopen"}
            onClick={() => setConfirming("reopen")}
          >
            확정 취소
          </Button>
        ) : (
          <>
            <p className="mb-2 text-[14px] text-ink-2">아직 바꿀 수 있어요. 확정하면 친구들이 보낼 돈과 계좌를 봐요.</p>
            <Button
              className="w-full"
              busy={busy === "finalize"}
              disabled={view.readiness_errors.length > 0}
              onClick={() => setConfirming("finalize")}
            >
              정산 확정하기
            </Button>
          </>
        )}
      </BottomBar>
      {confirming === "finalize" && (
        <ConfirmSheet
          title="정산을 확정할까요?"
          body="확정하면 결제와 참여를 바꿀 수 없어요. 송금 금액이 정해져요."
          confirmLabel="확정하기"
          onConfirm={() => act("finalize", (api) => api.finalize(tripId, token), "정산을 확정했어요")}
          onClose={() => setConfirming(null)}
        />
      )}
      {confirming === "reopen" && (
        <ConfirmSheet
          title="확정을 취소할까요?"
          body="송금 완료 표시도 지워지고, 결제를 다시 고칠 수 있어요."
          confirmLabel="확정 취소"
          danger
          onConfirm={() => act("reopen", (api) => api.reopen(tripId, token), "확정을 취소했어요")}
          onClose={() => setConfirming(null)}
        />
      )}
    </div>
  );
}

function ShareTab({ ctx }: { ctx: TripCtx }) {
  const { view, tripId, token, toast } = ctx;
  const session = useSession();
  // 친구 토큰은 TripView에 없어 여행을 만든 브라우저에만 남는다. 다른 기기에서는 새로 만든다.
  const raw = useSyncExternalStore(subscribeLocal, savedTripsRaw, () => "[]");
  const saved = raw ? findSavedTrip(tripId) : undefined;
  const shareToken = saved?.share_token;
  const [rotating, setRotating] = useState(false);

  const [confirmRotate, setConfirmRotate] = useState(false);

  async function rotate() {
    if (rotating) return;
    // 이미 친구 링크가 있으면 예전 링크가 막힌다는 확인 시트를 먼저 띄운다.
    if (shareToken && !confirmRotate) {
      setConfirmRotate(true);
      return;
    }
    setRotating(true);
    try {
      const api = await getApi();
      const { share_token } = await api.rotateShareToken(tripId, token);
      saveTrip({
        trip_id: tripId,
        name: saved?.name ?? view.trip.name,
        admin_token: token,
        share_token,
      });
      toast(shareToken ? "새 친구 링크를 만들었어요. 친구들에게 다시 보내 주세요." : "친구 링크를 만들었어요");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "링크를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    } finally {
      setRotating(false);
    }
  }
  const friendUrl = shareToken ? tripUrl(tripId, shareToken) : null;
  const sheet = canShare();

  async function copy(text: string, done: string) {
    toast((await copyText(text)) ? done : "복사하지 못했어요. 길게 눌러 직접 복사해 주세요.");
  }

  async function invite(url: string) {
    const text = messageWithLink(`'${view.trip.name}' 정산이에요. 아래 링크에서 내 몫을 확인해 주세요.`, url);
    const result = await shareOrCopy(text);
    if (result === "copied") toast("초대 메시지를 복사했어요. 카카오톡에 붙여 넣어 주세요.");
    if (result === "failed") toast("복사하지 못했어요. 링크만 복사해 주세요.");
  }

  return (
    <div className="px-5 pt-6">
      <h2 className="text-[17px] font-bold">일행에게 초대 보내기</h2>
      <p className="mt-1 text-[15px] text-ink-2">
        링크를 받은 친구는 자기 이름을 고르고, 함께하지 않은 결제를 직접 빼요. 확정한 뒤에는 보낼 돈과 계좌를 봐요.
      </p>
      {friendUrl ? (
        <>
          <Button className="mt-5 w-full" onClick={() => invite(friendUrl)}>
            {sheet ? "카카오톡으로 초대 보내기" : "초대 메시지 복사"}
          </Button>
          <Button variant="secondary" className="mt-2 w-full" onClick={() => copy(friendUrl, "친구 링크를 복사했어요")}>
            링크만 복사
          </Button>
          <p className="mt-3 truncate text-[13px] text-ink-3">{friendUrl}</p>
          <button
            type="button"
            disabled={rotating}
            onClick={rotate}
            className="-ml-1 min-h-11 px-1 text-[14px] text-ink-3 underline underline-offset-2 disabled:opacity-60"
          >
            {rotating ? "만드는 중" : "링크 다시 만들기"}
          </button>
        </>
      ) : (
        <>
          <Notice className="mt-4">
            이 기기에는 친구 링크가 없어요. 새로 만들면 예전에 보낸 친구 링크는 더 이상 열리지 않아요.
          </Notice>
          <Button className="mt-3 w-full" busy={rotating} onClick={rotate}>
            친구 링크 만들기
          </Button>
        </>
      )}

      <PayoutSection ctx={ctx} />

      <Members ctx={ctx} />

      {token && (
        <section className="mt-12 border-t border-line pt-4">
          <h3 className="text-[15px] font-semibold">총무 링크</h3>
          <p className="mt-0.5 text-[14px] text-ink-3">
            {session && view.trip.owned
              ? "이 여행은 내 계정에 저장돼 있어요. 다른 기기에서도 로그인하면 열 수 있어요."
              : "이 링크를 잃어버리면 다시 들어올 수 없어요. 나만 볼 수 있는 곳에 보관해 주세요."}
          </p>
          <button
            type="button"
            onClick={() => copy(tripUrl(tripId, token), "총무 링크를 복사했어요")}
            className="-ml-1 mt-1 min-h-11 px-1 text-[15px] font-semibold text-accent"
          >
            총무 링크 복사
          </button>
        </section>
      )}
      {confirmRotate && (
        <ConfirmSheet
          title="친구 링크를 다시 만들까요?"
          body="새 링크를 만들면 지금 친구들이 가진 링크는 더 이상 열리지 않아요. 새 링크를 다시 보내야 해요."
          confirmLabel="다시 만들기"
          danger
          onConfirm={rotate}
          onClose={() => setConfirmRotate(false)}
        />
      )}
    </div>
  );
}

/** 일행 목록(연결됨 표시)과, 접어 둔 "가입한 친구를 계정으로 연결". */
function Members({ ctx }: { ctx: TripCtx }) {
  const { view } = ctx;
  const session = useSession();
  const [inviting, setInviting] = useState<string | null>(null);
  const target = view.members.find((m) => m.id === inviting);
  const [editingPayout, setEditingPayout] = useState<string | null>(null);
  const payoutOf = view.members.find((m) => m.id === editingPayout);
  const { tripId, token, runForSheet, toast } = ctx;

  async function savePayout(memberId: string, payout: Payout) {
    // 총무 일행은 예전 경로(PATCH payout)로, 다른 일행은 사람별 경로로 저장한다.
    const failed = await runForSheet((api) =>
      memberId === view.trip.leader_member_id ? api.updatePayout(tripId, token, payout) : api.setMemberPayout(tripId, token, memberId, payout),
    );
    if (!failed) {
      toast("받을 계좌를 저장했어요");
      setEditingPayout(null);
    }
    return failed;
  }
  const unlinked = view.members.filter((m) => !m.linked);
  return (
    <>
      <section className="mt-10" aria-labelledby="members-title">
        <h2 id="members-title" className="text-[17px] font-bold">
          일행
        </h2>
        <ul className="mt-2 border-t border-line">
          {view.members.map((m) => (
            <li key={m.id} className="flex min-h-13 items-center justify-between gap-3 border-b border-line">
              <span className="min-w-0 font-medium">
                {m.name}
                {m.id === view.trip.leader_member_id && <span className="ml-1.5 text-[13px] font-normal text-ink-3">총무</span>}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {m.linked && <Tag tone="ok">연결됨</Tag>}
                {m.payout !== undefined && (
                  <button
                    type="button"
                    onClick={() => setEditingPayout(m.id)}
                    aria-label={hasPayout(m.payout) ? `${m.name}의 받을 계좌 고치기` : `${m.name}의 받을 계좌 넣기`}
                    className={`-mr-2 min-h-11 shrink-0 px-2 text-[14px] ${hasPayout(m.payout) ? "text-ink-2" : "font-semibold text-accent"}`}
                  >
                    {hasPayout(m.payout) ? "계좌 있음" : "계좌 넣기"}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {unlinked.length > 0 && (
        <details className="group mt-8 border-t border-line pt-1">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3">
            <span className="text-[15px] font-semibold">가입한 친구를 계정으로 연결</span>
            <span className="shrink-0 text-[14px] text-accent group-open:hidden">펼치기</span>
            <span className="hidden shrink-0 text-[14px] text-accent group-open:inline">접기</span>
          </summary>
          <p className="text-[14px] text-ink-3">메일은 보내지 않아요. 가입한 친구의 계정에 이 여행이 바로 뜨고 알림이 가요.</p>
          <ul className="mt-2 border-t border-line">
            {unlinked.map((m) => (
              <li key={m.id} className="flex min-h-13 items-center justify-between gap-3 border-b border-line">
                <span className="min-w-0 font-medium">{m.name}</span>
                <button
                  type="button"
                  onClick={() => setInviting(m.id)}
                  aria-label={`${m.name}을 계정과 연결하기`}
                  className="-mr-2 min-h-11 shrink-0 px-2 text-[15px] font-semibold text-accent"
                >
                  연결하기
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {payoutOf && (
        <Sheet title={`${payoutOf.name}님의 받을 계좌`} onClose={() => setEditingPayout(null)}>
          <div className="pt-2 pb-2">
            <PayoutForm initial={payoutOf.payout} onSave={(p) => savePayout(payoutOf.id, p)} />
          </div>
        </Sheet>
      )}
      {target && <InviteSheet ctx={ctx} memberId={target.id} memberName={target.name} loggedIn={Boolean(session)} onClose={() => setInviting(null)} />}
    </>
  );
}

function InviteSheet({
  ctx,
  memberId,
  memberName,
  loggedIn,
  onClose,
}: {
  ctx: TripCtx;
  memberId: string;
  memberName: string;
  loggedIn: boolean;
  onClose: () => void;
}) {
  const { tripId, token, run, toast, pause } = ctx;
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [contacts, setContacts] = useState<Contact[] | null>(null);

  useEffect(() => pause(), [pause]);
  useEffect(() => {
    if (!loggedIn) return;
    let live = true;
    getApi()
      .then((api) => api.contacts())
      .then(
        (list) => {
          if (live) setContacts(list);
        },
        () => {
          if (live) setContacts([]);
        },
      );
    return () => {
      live = false;
    };
  }, [loggedIn]);

  async function send(key: string, target: InviteTarget) {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      const api = await getApi();
      const next = await api.invite(tripId, token, target);
      await run(async () => next);
      toast(`${memberName}님을 계정과 연결했어요`);
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      setBusy(null);
    }
  }

  return (
    <Sheet title={`${memberName}님을 계정과 연결`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError("이메일 주소를 확인해 주세요.");
          send("email", { member_id: memberId, email: email.trim() });
        }}
        noValidate
        className="pt-2"
      >
        <Field label="가입한 이메일" hint="가입한 계정이 없으면 링크를 보내 주세요." error={error}>
          <input
            className={inputClass}
            type="email"
            inputMode="email"
            value={email}
            aria-invalid={Boolean(error)}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Button type="submit" className="mt-3 w-full" busy={busy === "email"}>
          연결하기
        </Button>
      </form>
      {loggedIn && (
        <section className="mt-6">
          <h3 className="text-[15px] font-semibold">함께 갔던 사람</h3>
          {contacts === null ? (
            <Skeleton className="mt-2 h-12 w-full" />
          ) : contacts.length === 0 ? (
            <p className="mt-1 text-[14px] text-ink-3">계정으로 함께한 사람이 아직 없어요.</p>
          ) : (
            <ul className="mt-1 border-t border-line">
              {contacts.map((c) => (
                <li key={c.user_id} className="flex min-h-14 items-center justify-between gap-3 border-b border-line">
                  <div className="min-w-0">
                    <p className="font-medium">{c.display_name}</p>
                    <p className="truncate text-[13px] text-ink-3">{c.email_hint}</p>
                  </div>
                  <Button
                    variant="secondary"
                    className="shrink-0"
                    busy={busy === c.user_id}
                    onClick={() => send(c.user_id, { member_id: memberId, user_id: c.user_id })}
                  >
                    고르기
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </Sheet>
  );
}

/** 받을 계좌(총무): 보고 고친다. 토스 아이디가 있으면 친구 메시지에 토스 주소가 붙는다. */
function PayoutSection({ ctx }: { ctx: TripCtx }) {
  const payout = ctx.view.trip.payout;
  const [editing, setEditing] = useState(false);
  const rows: [string, string | null | undefined][] = [
    ["은행", payout?.bank],
    ["계좌번호", payout?.account_number],
    ["예금주", payout?.account_holder],
    ["토스 아이디", payout?.toss_id ? `@${payout.toss_id}` : null],
  ];
  return (
    <section className="mt-10" aria-labelledby="payout-title">
      <div className="flex items-center justify-between">
        <h2 id="payout-title" className="text-[17px] font-bold">
          받을 계좌
        </h2>
        <button type="button" onClick={() => setEditing(true)} className="-mr-2 min-h-11 px-2 text-[15px] font-semibold text-accent">
          고치기
        </button>
      </div>
      <dl className="mt-1 border-t border-line">
        {rows.map(([label, value]) => (
          <div key={label} className="flex min-h-11 items-center justify-between gap-3 border-b border-line">
            <dt className="text-[15px] text-ink-3">{label}</dt>
            <dd className={`truncate text-[15px] tabular-nums ${value ? "" : "text-ink-3"}`}>{value || "없음"}</dd>
          </div>
        ))}
      </dl>
      {!payout?.toss_id && (
        <p className="mt-2 text-[14px] text-ink-2">
          토스 아이디를 넣으면 친구가 바로 토스로 보낼 수 있어요.{" "}
          <button type="button" onClick={() => setEditing(true)} className="inline-flex min-h-11 items-center font-semibold text-accent">
            넣기
          </button>
        </p>
      )}
      {editing && <PayoutSheet ctx={ctx} onClose={() => setEditing(false)} />}
    </section>
  );
}

function PayoutSheet({ ctx, onClose }: { ctx: TripCtx; onClose: () => void }) {
  const { view, tripId, token, runForSheet, toast, pause } = ctx;
  useEffect(() => pause(), [pause]);

  async function save(payout: Payout) {
    const failed = await runForSheet((api) => api.updatePayout(tripId, token, payout));
    if (!failed) {
      toast("받을 계좌를 저장했어요");
      onClose();
    }
    return failed;
  }

  return (
    <Sheet title="받을 계좌 고치기" onClose={onClose}>
      <div className="pt-2 pb-2">
        <PayoutForm initial={view.trip.payout} onSave={save} />
      </div>
    </Sheet>
  );
}
