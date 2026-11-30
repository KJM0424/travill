import type { Category } from "./api";
import { tripPath } from "./link";

export const CATEGORY_LABEL: Record<Category, string> = {
  food: "식사",
  cafe: "카페",
  lodging: "숙소",
  transport: "교통",
  shopping: "장보기",
  activity: "놀거리",
  etc: "기타",
};

/** 28000 → "28,000원" */
export function won(amount: number): string {
  return `${amount.toLocaleString("ko-KR")}원`;
}

/** "2026-11-20" → "11월 20일 (금)" */
export function dayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  const week = "일월화수목금토"[d.getDay()];
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${week})`;
}

/** "2026-11-20", "2026-11-22" → "11월 20일 ~ 22일" */
export function dateRange(start: string, end: string): string {
  const [, sm, sd] = start.split("-").map(Number);
  const [, em, ed] = end.split("-").map(Number);
  if (!sm || !em) return `${start} ~ ${end}`;
  if (start === end) return `${sm}월 ${sd}일`;
  return sm === em ? `${sm}월 ${sd}일 ~ ${ed}일` : `${sm}월 ${sd}일 ~ ${em}월 ${ed}일`;
}

/** 일시의 "19:12" 부분. 시간을 모르면 빈 문자열. */
export function timeLabel(paidAt: string | null, timeKnown: boolean): string {
  return paidAt && timeKnown ? paidAt.slice(11, 16) : "";
}

/** 공유용 전체 주소. */
export function tripUrl(tripId: string, token: string): string {
  return `${window.location.origin}${tripPath(tripId, token)}`;
}

/** 글자를 클립보드에 넣는다. 성공하면 true. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
