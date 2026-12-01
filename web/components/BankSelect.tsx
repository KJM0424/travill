"use client";

import { useState } from "react";
import { BANK_NAMES, matchBank } from "@/lib/banks";
import { inputClass } from "./ui";

const OTHER = "__other__";

/**
 * 은행 고르기. 목록에서 고르고, 없으면 "기타(직접 입력)"로 적는다.
 * value와 onChange는 서버에 보낼 은행 이름(목록의 표시 이름 또는 직접 적은 이름)이다.
 * 이미 저장된 자유 입력 이름은 다른 표기 표로 목록에 맞춰 보이고, 못 맞추면 기타로 본다.
 */
export default function BankSelect({
  value,
  onChange,
  invalid,
}: {
  value: string;
  onChange: (bank: string) => void;
  invalid?: boolean;
}) {
  const matched = matchBank(value);
  const [other, setOther] = useState(Boolean(value) && !matched);
  const selected = other ? OTHER : (matched?.name ?? "");
  return (
    <>
      <select
        className={inputClass}
        value={selected}
        aria-invalid={invalid}
        onChange={(e) => {
          if (e.target.value === OTHER) {
            setOther(true);
            onChange("");
          } else {
            setOther(false);
            onChange(e.target.value);
          }
        }}
      >
        <option value="">은행을 골라 주세요</option>
        {BANK_NAMES.map((b) => (
          <option key={b} value={b}>
            {b}
          </option>
        ))}
        <option value={OTHER}>기타(직접 입력)</option>
      </select>
      {other && (
        <input
          className={`${inputClass} mt-2`}
          value={value}
          aria-label="은행 이름 직접 입력"
          aria-invalid={invalid}
          onChange={(e) => onChange(e.target.value)}
          placeholder="은행 이름"
        />
      )}
    </>
  );
}
