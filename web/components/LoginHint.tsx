"use client";

import Link from "next/link";
import { rememberReturn } from "@/lib/account";

/** 링크로 들어온 사람에게 보이는 작은 로그인 안내. */
export default function LoginHint({ plain = false }: { plain?: boolean }) {
  if (plain) {
    return (
      <Link href="/login" onClick={rememberReturn} className="inline-flex min-h-12 items-center font-semibold text-accent">
        로그인
      </Link>
    );
  }
  return (
    <p className="mt-2 text-[14px] text-ink-3">
      로그인하면 다음에 링크 없이 볼 수 있어요.{" "}
      <Link href="/login" onClick={rememberReturn} className="inline-flex min-h-11 items-center font-semibold text-accent">
        로그인
      </Link>
    </p>
  );
}
