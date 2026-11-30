"use client";

import { useSyncExternalStore } from "react";
import { isServerWaking, subscribeServerWaking } from "@/lib/api";
import { Spinner } from "./ui";

/** 잠든 서버를 깨우느라 요청이 오래 걸릴 때 화면 위에 띄우는 안내. */
export default function WakingBanner() {
  const waking = useSyncExternalStore(subscribeServerWaking, isServerWaking, () => false);
  if (!waking) return null;
  return (
    <div role="status" className="sticky top-0 z-30 flex items-center gap-2 bg-accent-soft px-5 py-3 text-[15px] text-accent">
      <Spinner />
      <span>서버를 깨우는 중이에요. 최대 1분쯤 걸려요.</span>
    </div>
  );
}
