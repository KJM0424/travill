"use client";

import { useEffect, useState } from "react";
import type { Transfer } from "@/lib/api";
import { kakaoPaySendUrl, tossSendUrl } from "@/lib/apps";
import { useIsTouch } from "@/lib/device";
import { copyText, won } from "@/lib/format";
import { messageWithLink, shareOrCopy } from "@/lib/share";
import type { TripCtx } from "./TripScreen";
import { Button, Sheet } from "./ui";

/**
 * 보내는 사람의 송금 한 건. 버튼 한 번에 계좌와 금액을 복사하고 송금 앱을 열 수 있게 하며,
 * 다른 앱에 갔다 돌아오면 "송금을 마쳤나요?"를 묻는다.
 */
export default function SendTransfer({ ctx, t, friendUrl }: { ctx: TripCtx; t: Transfer; friendUrl: string | null }) {
  const { view, tripId, token, run, toast } = ctx;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const receiver = view.members.find((m) => m.id === t.to_member_id);
  const to = receiver?.name ?? "";
  // 화면에는 받는 사람이 넣은 모양(하이픈 포함)으로 보이고, 복사는 숫자만(pay.copy_text)이다.
  const shownAccount = receiver?.payout?.account_number ?? t.pay?.account_number ?? null;

  async function markSent(sent: boolean) {
    if (busy || !t.id) return false;
    setBusy(true);
    const ok = await run((api) => api.markSent(tripId, token, t.id!, sent));
    setBusy(false);
    if (ok) toast(sent ? "보냈다고 표시했어요" : "표시를 지웠어요");
    return ok;
  }

  async function start() {
    if (!t.pay) return;
    const copied = await copyText(t.pay.copy_text);
    if (!copied) toast("복사하지 못했어요. 아래 계좌를 직접 적어 주세요.");
    setOpen(true);
  }

  async function askAccount() {
    // 친구 링크가 없으면(계정으로 연 화면) 링크 없이도 말이 되는 문장으로 보낸다.
    const text = friendUrl
      ? messageWithLink(`${to}님, '${view.trip.name}' 정산에서 받을 돈이 있어요. 아래 링크에서 받을 계좌를 넣어 주세요.`, friendUrl)
      : `${to}님, '${view.trip.name}' 정산에서 받을 돈이 있어요. Travill 앱의 '${view.trip.name}'에서 받을 계좌를 넣어 주세요.`;
    const result = await shareOrCopy(text);
    if (result === "copied") toast("요청 메시지를 복사했어요. 카카오톡에 붙여 넣어 주세요.");
    if (result === "failed") toast("복사하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
  }

  return (
    <li className="border-b border-line py-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 text-[17px] font-semibold">{to}님께</p>
        <p className="shrink-0 text-[20px] font-bold tabular-nums">{won(t.amount)}</p>
      </div>
      {t.sent_at ? (
        <div className="mt-3 flex min-h-12 items-center justify-between rounded-xl bg-ok-soft px-4">
          <span className="font-semibold text-ok">보냈어요</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => markSent(false)}
            aria-label={`${to}님께 보낸 송금의 표시 지우기`}
            className="-mr-2 min-h-11 shrink-0 px-2 text-[15px] text-ok underline underline-offset-2"
          >
            표시 지우기
          </button>
        </div>
      ) : t.pay ? (
        <>
          <Button className="mt-3 w-full" onClick={start}>
            {to}에게 {won(t.amount)} 보내기
          </Button>
          <div className="mt-1 flex items-center justify-between gap-3">
            <p className="min-w-0 text-[13px] text-ink-3">누르면 계좌와 금액이 복사돼요.</p>
            {/* 앱에서 돌아올 때 묻는 시트와 별개로, 언제든 보냈다고 표시할 수 있게 늘 둔다. */}
            <button
              type="button"
              disabled={busy}
              onClick={() => markSent(true)}
              aria-label={`${to}님께 보낸 송금을 보냈어요로 표시`}
              className="-mr-2 min-h-11 shrink-0 px-2 text-[15px] font-semibold text-accent disabled:text-ink-3"
            >
              보냈어요
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-2 text-[15px] text-ink-2">{to}님이 아직 받을 계좌를 넣지 않았어요.</p>
          <div className="mt-2 flex gap-2">
            <Button variant="secondary" className="min-w-0 flex-1" onClick={askAccount} aria-label={`${to}님에게 계좌 알려 달라고 하기`}>
              계좌 알려 달라고 하기
            </Button>
            <Button
              variant="secondary"
              className="shrink-0"
              busy={busy}
              onClick={() => markSent(true)}
              aria-label={`${to}님께 보낸 송금을 보냈어요로 표시`}
            >
              보냈어요
            </Button>
          </div>
        </>
      )}
      {open && t.pay && (
        <SendSheet t={t} to={to} account={shownAccount} onClose={() => setOpen(false)} onSent={() => markSent(true)} busy={busy} />
      )}
    </li>
  );
}

function SendSheet({
  t,
  to,
  account,
  onClose,
  onSent,
  busy,
}: {
  t: Transfer;
  to: string;
  account: string | null;
  onClose: () => void;
  onSent: () => Promise<boolean>;
  busy: boolean;
}) {
  const pay = t.pay!;
  // 제목은 실제로 복사한 내용에 맞춘다(계좌 없이 금액만일 수 있다).
  const copiedAccount = Boolean(pay.account_number && pay.copy_text.includes(pay.account_number));
  const touch = useIsTouch();
  const [returned, setReturned] = useState(false);
  // 송금 앱 버튼은 폰에서만, 은행을 그 앱의 은행명·코드로 맞출 수 있을 때만 보인다.
  const number = pay.account_number ?? "";
  const tossUrl = touch && number ? tossSendUrl(pay.bank, number, t.amount) : null;
  const kakaoUrl = touch && number ? kakaoPaySendUrl(pay.bank, number, t.amount) : null;

  // 다른 앱(또는 탭)에 갔다가 돌아오면 송금을 마쳤는지 묻는다.
  useEffect(() => {
    let left = false;
    const onChange = () => {
      if (document.visibilityState === "hidden") left = true;
      else if (left) setReturned(true);
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);

  if (returned) {
    return (
      <Sheet title="송금을 마쳤나요?" onClose={onClose}>
        <p className="pt-1 text-[15px] text-ink-2">
          {to}님께 {won(t.amount)}을 보냈다면 표시해 주세요. {to}님에게도 알려져요.
        </p>
        <div className="mt-5 flex flex-col gap-2 pb-2">
          <Button className="w-full" busy={busy} onClick={async () => (await onSent()) && onClose()}>
            보냈어요
          </Button>
          <Button variant="secondary" className="w-full" onClick={onClose}>
            아직이에요
          </Button>
        </div>
      </Sheet>
    );
  }

  const appLink = "flex min-h-12 w-full items-center justify-center rounded-xl px-4 font-semibold";
  return (
    <Sheet title={copiedAccount ? "계좌와 금액을 복사했어요" : "금액을 복사했어요"} onClose={onClose}>
      <dl className="mt-1 border-t border-line">
        {account && <Row label="계좌" value={`${pay.bank ?? ""} ${account}`.trim()} big />}
        {pay.account_holder && <Row label="예금주" value={pay.account_holder} />}
        <Row label="금액" value={won(t.amount)} big />
      </dl>
      <div className="mt-4 flex flex-col gap-2 pb-2">
        {/* 사용자가 누른 <a href>로만 연다(안드로이드 크롬은 사용자 동작 없이 바꾼 주소를 막을 수 있다). */}
        {tossUrl && (
          <a href={tossUrl} className={`${appLink} bg-accent text-white active:bg-accent-press`}>
            토스로 보내기
          </a>
        )}
        {kakaoUrl && (
          <a href={kakaoUrl} className={`${appLink} bg-surface text-ink active:bg-line`}>
            카카오페이로 보내기
          </a>
        )}
        <p className="text-[14px] text-ink-2">앱이 열리지 않으면 계좌와 금액이 복사돼 있으니 은행 앱에 붙여 넣어 주세요.</p>
        <Button variant="plain" className="w-full" onClick={onClose}>
          다른 앱으로 보낼게요
        </Button>
      </div>
    </Sheet>
  );
}

function Row({ label, value, big = false }: { label: string; value: string; big?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line py-3">
      <dt className="shrink-0 text-[15px] text-ink-3">{label}</dt>
      <dd className={`text-right tabular-nums ${big ? "text-[19px] font-bold" : "text-[16px]"}`}>{value}</dd>
    </div>
  );
}
