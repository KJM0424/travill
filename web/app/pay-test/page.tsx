"use client";

import { useState, useSyncExternalStore } from "react";
import { payTestCandidates } from "@/lib/apps";
import BankSelect from "@/components/BankSelect";
import { Field, inputClass } from "@/components/ui";

const noSubscribe = () => () => {};

/**
 * 송금 앱 주소 확인 화면. 어디에도 링크하지 않는다.
 * 사용자가 자기 폰에서 후보 주소를 눌러 보고, 어떤 번호가 열리는지 알려 주기 위한 화면이다.
 */
export default function PayTest() {
  const [bank, setBank] = useState("카카오뱅크");
  const [account, setAccount] = useState("3333-01-2345678");
  const [amount, setAmount] = useState("1000");
  const ua = useSyncExternalStore(noSubscribe, () => navigator.userAgent, () => "");
  const won = Number(amount.replace(/\D/g, "")) || 0;
  const candidates = payTestCandidates(bank, account, won);

  return (
    <main className="px-5 pt-6 pb-16">
      <h1 className="text-[22px] font-bold">송금 앱 주소 확인</h1>
      <p className="mt-2 text-[15px] text-ink-2">
        눌러 보고 열리는 번호와, 계좌·금액이 채워졌는지 알려 주세요. 기종과 브라우저도요.
      </p>
      <p className="mt-2 break-all text-[12px] text-ink-3">{ua}</p>

      <div className="mt-6 flex flex-col gap-4">
        <Field label="은행">
          <BankSelect value={bank} onChange={setBank} />
        </Field>
        <Field label="계좌번호">
          <input className={inputClass} inputMode="numeric" value={account} onChange={(e) => setAccount(e.target.value)} />
        </Field>
        <Field label="금액 (원)">
          <input className={inputClass} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      </div>

      <ol className="mt-8 flex flex-col gap-5">
        {candidates.map((c, i) => (
          <li key={c.label}>
            <a
              href={c.url}
              className="flex min-h-14 w-full items-center gap-3 rounded-xl bg-accent px-4 font-semibold text-white active:bg-accent-press"
            >
              <span className="text-[18px] tabular-nums">{"①②③④⑤⑥⑦⑧"[i]}</span>
              <span>{c.label}</span>
            </a>
            <p className="mt-1 break-all font-mono text-[12px] text-ink-3">{c.url}</p>
          </li>
        ))}
      </ol>
    </main>
  );
}
