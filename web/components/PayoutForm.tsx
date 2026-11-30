"use client";

import { useState } from "react";
import type { Payout } from "@/lib/api";
import { BANKS } from "@/lib/banks";
import { cleanTossId } from "@/lib/toss";
import { Button, Field, inputClass } from "./ui";

/** 받을 계좌 입력(은행, 계좌번호, 예금주, 토스 아이디). 검사를 통과하면 onSave를 부른다. */
export default function PayoutForm({
  initial,
  submitLabel = "저장",
  onSave,
  note,
}: {
  initial: Payout | null | undefined;
  submitLabel?: string;
  onSave: (payout: Payout) => Promise<boolean>;
  note?: string;
}) {
  const [bank, setBank] = useState(initial?.bank ?? "");
  const [account, setAccount] = useState(initial?.account_number ?? "");
  const [holder, setHolder] = useState(initial?.account_holder ?? "");
  const [tossId, setTossId] = useState(initial?.toss_id ?? "");
  const [errors, setErrors] = useState<{ account?: string; toss?: string }>({});
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    const found: typeof errors = {};
    const toss = cleanTossId(tossId);
    if (account.trim() && !/^\d{8,16}$/.test(account.replace(/[\s-]/g, ""))) found.account = "계좌번호는 숫자와 -로 8~16자리를 적어 주세요.";
    if (toss === null) found.toss = "토스 아이디는 영문, 숫자, 점, 밑줄로 적어 주세요.";
    if (!account.trim() && !toss) found.account = "계좌번호나 토스 아이디 중 하나는 적어 주세요.";
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    await onSave({ bank: bank.trim() || null, account_number: account.trim() || null, account_holder: holder.trim() || null, toss_id: toss || null });
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-4">
      <Field label="은행">
        <input className={inputClass} list="payout-banks" value={bank} onChange={(e) => setBank(e.target.value)} placeholder="카카오뱅크" />
        <datalist id="payout-banks">
          {BANKS.map((b) => (
            <option key={b} value={b} />
          ))}
        </datalist>
      </Field>
      <Field label="계좌번호" error={errors.account}>
        <input
          className={inputClass}
          inputMode="numeric"
          value={account}
          aria-invalid={Boolean(errors.account)}
          onChange={(e) => setAccount(e.target.value)}
          placeholder="숫자와 -"
        />
      </Field>
      <Field label="예금주">
        <input className={inputClass} value={holder} onChange={(e) => setHolder(e.target.value)} />
      </Field>
      <Field label="토스 아이디 (선택)" hint="넣어 두면 친구가 메시지에서 눌러 바로 토스로 보낼 수 있어요." error={errors.toss}>
        <input
          className={inputClass}
          value={tossId}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={Boolean(errors.toss)}
          onChange={(e) => setTossId(e.target.value)}
          placeholder="@아이디 또는 toss.me/아이디"
        />
      </Field>
      {note && <p className="text-[14px] text-ink-3">{note}</p>}
      <Button className="w-full" busy={busy} onClick={save}>
        {submitLabel}
      </Button>
    </div>
  );
}
