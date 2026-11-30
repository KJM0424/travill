"use client";

import { useState } from "react";
import type { Payout } from "@/lib/api";
import { BANKS } from "@/lib/banks";
import { payoutErrors, toPayout, type PayoutErrors } from "@/lib/payout";
import { Button, Field, inputClass } from "./ui";

/**
 * 받을 계좌 입력(은행, 계좌번호, 예금주, 토스 아이디). 계좌번호를 적으면 은행과 예금주가 필수다.
 * onSave는 실패하면 그 이유를, 성공하면 null을 돌려준다. 이유는 저장 버튼 위에 남는다.
 */
export default function PayoutForm({
  initial,
  submitLabel = "저장",
  onSave,
  note,
}: {
  initial: Payout | null | undefined;
  submitLabel?: string;
  onSave: (payout: Payout) => Promise<string | null>;
  note?: string;
}) {
  const [bank, setBank] = useState(initial?.bank ?? "");
  const [account, setAccount] = useState(initial?.account_number ?? "");
  const [holder, setHolder] = useState(initial?.account_holder ?? "");
  const [tossId, setTossId] = useState(initial?.toss_id ?? "");
  const [errors, setErrors] = useState<PayoutErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 고치기 시작하면 서버가 거절한 이유는 지운다.
  const edit = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    set(e.target.value);
    setServerError(null);
  };

  async function save() {
    if (busy) return;
    const input = { bank, account_number: account, account_holder: holder, toss_id: tossId };
    const found = payoutErrors(input, { required: true });
    setErrors(found);
    if (Object.keys(found).length) return;
    const payout = toPayout(input);
    if (!payout) return;
    setBusy(true);
    setServerError(await onSave(payout));
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-4">
      <Field label="은행" error={errors.bank}>
        <input
          className={inputClass}
          list="payout-banks"
          value={bank}
          aria-invalid={Boolean(errors.bank)}
          onChange={edit(setBank)}
          placeholder="예: 카카오뱅크"
        />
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
          onChange={edit(setAccount)}
          placeholder="숫자와 -"
        />
      </Field>
      <Field label="예금주" error={errors.holder}>
        <input className={inputClass} value={holder} aria-invalid={Boolean(errors.holder)} onChange={edit(setHolder)} />
      </Field>
      <Field label="토스 아이디 (선택)" hint="넣어 두면 친구가 메시지에서 눌러 바로 토스로 보낼 수 있어요." error={errors.toss}>
        <input
          className={inputClass}
          value={tossId}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={Boolean(errors.toss)}
          onChange={edit(setTossId)}
          placeholder="@아이디 또는 toss.me/아이디"
        />
      </Field>
      {note && <p className="text-[14px] text-ink-3">{note}</p>}
      {serverError && (
        <p role="alert" className="rounded-xl bg-bad-soft px-4 py-3 text-[15px] text-bad">
          {serverError}
        </p>
      )}
      <Button className="w-full" busy={busy} onClick={save}>
        {submitLabel}
      </Button>
    </div>
  );
}
