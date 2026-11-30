import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import WakingBanner from "@/components/WakingBanner";

// Pretendard (SIL OFL 1.1, app/fonts/Pretendard-LICENSE.txt)
const pretendard = localFont({
  src: "./fonts/PretendardVariable.woff2",
  weight: "45 920",
  display: "swap",
  variable: "--font-pretendard",
});

export const metadata: Metadata = {
  title: "Travill",
  description: "여행 영수증을 AI로 읽고, 일행이 링크 하나로 함께 보는 정산",
  referrer: "no-referrer",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Travill", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className={`${pretendard.variable} antialiased`}>
      <body>
        <div className="mx-auto min-h-dvh w-full max-w-[520px] bg-bg sm:border-x sm:border-line">
          <WakingBanner />
          {children}
        </div>
      </body>
    </html>
  );
}
