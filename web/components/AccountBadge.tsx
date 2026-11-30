"use client";

import Link from "next/link";
import { rememberReturn, useMe } from "@/lib/account";

/** 머리말 오른쪽: 로그인 전에는 로그인, 뒤에는 이름과 안 읽은 알림 개수. */
export default function AccountBadge() {
  const { session, me } = useMe();
  if (!session) {
    return (
      <Link href="/login" onClick={rememberReturn} className="-mr-2 inline-flex min-h-11 items-center px-2 text-[15px] text-ink-2">
        로그인
      </Link>
    );
  }
  const unread = me?.unread ?? 0;
  return (
    <Link
      href="/#notifications"
      className="-mr-2 inline-flex min-h-11 items-center gap-1.5 px-2 text-[15px] text-ink-2"
      aria-label={unread ? `${session.user.display_name}, 안 읽은 알림 ${unread}개` : session.user.display_name}
    >
      <span className="max-w-[8em] truncate">{session.user.display_name}</span>
      {unread > 0 && (
        <span className="min-w-5 rounded-full bg-accent px-1.5 text-center text-[12px] font-semibold leading-5 tabular-nums text-white">
          {unread}
        </span>
      )}
    </Link>
  );
}
