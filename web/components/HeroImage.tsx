"use client";

import { useState } from "react";

const HAS_HERO = process.env.NEXT_PUBLIC_HAS_HERO === "1";

/** 첫 화면의 장식 그림. public/hero.webp가 없거나 못 읽으면 자리도 차지하지 않는다. */
export default function HeroImage({ className = "" }: { className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!HAS_HERO || broken) return null;
  return (
    // 3:2 비율로 자리를 미리 잡아 불러오는 동안 화면이 흔들리지 않게 한다.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/hero.webp"
      alt=""
      width={600}
      height={400}
      decoding="async"
      onError={() => setBroken(true)}
      className={`aspect-[3/2] max-h-[220px] w-full object-contain ${className}`}
    />
  );
}
