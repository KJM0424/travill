// 은행 목록 한 곳. 화면에 보일 이름(서버에는 이 이름을 보낸다), 토스 송금 주소에 쓰는 은행명,
// 카카오페이 계좌송금 앱링크의 금융기관코드, 흔한 다른 표기.
// - 토스 은행명: 공개 프로젝트 nemokoala/TossMe의 components/constants.ts 목록을 따른다(공식 명세 아님).
//   그 목록에 없는 은행(산업, 씨티)은 null이라 토스 버튼을 보이지 않는다.
// - 카카오페이 코드: 카카오페이 계좌송금 앱링크 가이드 v1.0(2023-02-13)의 금융기관코드.

export interface BankInfo {
  name: string;
  toss: string | null;
  kakaopay: string | null;
  aliases: string[];
}

export const BANKS: BankInfo[] = [
  { name: "KB국민은행", toss: "국민", kakaopay: "004", aliases: ["국민", "국민은행", "KB", "KB국민", "KB은행"] },
  { name: "신한은행", toss: "신한", kakaopay: "088", aliases: ["신한"] },
  { name: "우리은행", toss: "우리", kakaopay: "020", aliases: ["우리"] },
  { name: "하나은행", toss: "하나", kakaopay: "081", aliases: ["하나", "KEB하나", "KEB하나은행"] },
  { name: "NH농협은행", toss: "농협", kakaopay: "011", aliases: ["농협", "농협은행", "NH", "NH농협"] },
  { name: "IBK기업은행", toss: "기업", kakaopay: "003", aliases: ["기업", "기업은행", "IBK"] },
  { name: "카카오뱅크", toss: "카카오뱅크", kakaopay: "090", aliases: ["카카오", "카뱅"] },
  { name: "토스뱅크", toss: "토스뱅크", kakaopay: "092", aliases: ["토스"] },
  { name: "케이뱅크", toss: "케이뱅크", kakaopay: "089", aliases: ["K뱅크", "케뱅"] },
  { name: "SC제일은행", toss: "SC제일", kakaopay: "023", aliases: ["SC제일", "제일은행", "SC"] },
  { name: "우체국", toss: "우체국", kakaopay: "071", aliases: ["우체국은행", "우정사업본부"] },
  { name: "새마을금고", toss: "새마을", kakaopay: "045", aliases: ["새마을", "MG새마을금고"] },
  { name: "신협", toss: "신협", kakaopay: "048", aliases: ["신용협동조합"] },
  { name: "수협은행", toss: "수협", kakaopay: "007", aliases: ["수협", "Sh수협은행"] },
  { name: "iM뱅크", toss: "대구", kakaopay: "031", aliases: ["대구", "대구은행", "DGB대구은행", "iM"] },
  { name: "부산은행", toss: "부산", kakaopay: "032", aliases: ["부산"] },
  { name: "경남은행", toss: "경남", kakaopay: "039", aliases: ["경남"] },
  { name: "광주은행", toss: "광주", kakaopay: "034", aliases: ["광주"] },
  { name: "전북은행", toss: "전북", kakaopay: "037", aliases: ["전북"] },
  { name: "제주은행", toss: "제주", kakaopay: "035", aliases: ["제주"] },
  { name: "KDB산업은행", toss: null, kakaopay: "002", aliases: ["산업", "산업은행", "KDB"] },
  { name: "씨티은행", toss: null, kakaopay: "027", aliases: ["씨티", "한국씨티은행", "시티은행"] },
];

/** 은행 이름 목록(고르기 칸에 보일 순서). */
export const BANK_NAMES = BANKS.map((b) => b.name);

const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();

/** 자유롭게 적힌 은행 이름을 목록의 은행으로 맞춘다. 못 맞추면 null. */
export function matchBank(name: string | null | undefined): BankInfo | null {
  const key = norm(name ?? "");
  if (!key) return null;
  return BANKS.find((b) => [b.name, b.toss ?? "", ...b.aliases].some((n) => n && norm(n) === key)) ?? null;
}
