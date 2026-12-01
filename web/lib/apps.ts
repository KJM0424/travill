// 송금 앱을 여는 주소. 모두 공식 명세가 아니거나 웹에서 여는 것이 확인되지 않은 형식이다.
// 실제 폰에서 열리는지는 사용자 확인 대기다(/pay-test 화면에서 눌러 본다).
// - 토스: 토스 앱이 송금 QR을 만들 때 쓰는 supertoss://send?amount&bank&accountNo&origin=qr.
//   근거는 토스페이먼츠 개발자 커뮤니티 글과 공개 프로젝트 nemokoala/TossMe(공식 문서 아님). bank는 토스 은행명.
// - 카카오페이: "카카오페이 계좌송금 앱링크 가이드" v1.0(2023-02-13)의 kakaopay://money/to/bank.
//   알림톡 버튼용으로 안내된 주소이고, 웹 페이지에서 여는 것은 확인되지 않았다.
// 사용자가 누른 <a href>로만 연다(안드로이드 크롬은 사용자 동작 없이 바꾼 주소를 막을 수 있다).

import { matchBank } from "./banks";

const digits = (s: string) => s.replace(/\D/g, "");

/** 토스로 보내기. 은행을 토스 은행명으로 맞출 수 없으면 null. */
export function tossSendUrl(bank: string | null, accountNumber: string, amount: number): string | null {
  const toss = matchBank(bank)?.toss;
  const account = digits(accountNumber);
  if (!toss || !account) return null;
  return `supertoss://send?amount=${amount}&bank=${encodeURIComponent(toss)}&accountNo=${account}&origin=qr`;
}

/** 카카오페이로 보내기. 금융기관코드를 모르면 null. */
export function kakaoPaySendUrl(bank: string | null, accountNumber: string, amount: number): string | null {
  const code = matchBank(bank)?.kakaopay;
  const account = digits(accountNumber);
  if (!code || !account) return null;
  return `kakaopay://money/to/bank?bank_code=${code}&bank_account_number=${account}&amount=${amount}`;
}

/** 확인 화면(/pay-test)에서 눌러 볼 후보 주소 8개. */
export function payTestCandidates(bank: string, accountNumber: string, amount: number): { label: string; url: string }[] {
  const info = matchBank(bank);
  const toss = encodeURIComponent(info?.toss ?? bank);
  const code = info?.kakaopay ?? "";
  const acc = digits(accountNumber);
  const tossQuery = `amount=${amount}&bank=${toss}&accountNo=${acc}&origin=qr`;
  const kakaoQuery = `bank_code=${code}&bank_account_number=${acc}&amount=${amount}`;
  return [
    { label: "토스 송금(QR 형식)", url: `supertoss://send?${tossQuery}` },
    { label: "토스 송금(origin 없이)", url: `supertoss://send?bank=${toss}&accountNo=${acc}&amount=${amount}` },
    { label: "토스 송금(안드로이드 intent)", url: `intent://send?${tossQuery}#Intent;scheme=supertoss;package=viva.republica.toss;end` },
    { label: "카카오페이 계좌송금", url: `kakaopay://money/to/bank?${kakaoQuery}` },
    { label: "카카오톡 안의 카카오페이 계좌송금", url: `kakaotalk://kakaopay/money/to/bank?${kakaoQuery}` },
    {
      label: "카카오페이 계좌송금(안드로이드 intent)",
      url: `intent://money/to/bank?${kakaoQuery}#Intent;scheme=kakaopay;package=com.kakaopay.app;end`,
    },
    { label: "토스 앱만 열기", url: "supertoss://" },
    { label: "카카오뱅크 앱만 열기", url: "kakaobank://" },
  ];
}
