// 토스 아이디(toss.me). 카카오톡 메시지에서는 https 주소만 눌리므로 송금 안내에 이 주소를 쓴다.

const TOSS_ID = /^[A-Za-z0-9._-]{1,40}$/;

/** 붙여 넣은 값에서 아이디만 꺼낸다(@, toss.me/, https:// 허용). 비었으면 "", 쓸 수 없으면 null. */
export function cleanTossId(input: string): string | null {
  const id = input
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^(www\.)?toss\.me\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "");
  if (!id) return "";
  return TOSS_ID.test(id) ? id : null;
}

/** "https://toss.me/{아이디}" */
export function tossMeUrl(id: string): string {
  return `https://toss.me/${encodeURIComponent(id)}`;
}
