// 송금 앱을 여는 주소. 앱 주소 형식은 공식 문서로 확인하지 못했다.
// 계좌와 금액은 먼저 클립보드에 복사하고, 이 주소로는 앱만 연다(토스는 복사한 계좌를 알아보고 보내기를 제안한다).
export const APP_LINKS = {
  toss: "supertoss://",
  kakaobank: "kakaobank://",
} as const;
