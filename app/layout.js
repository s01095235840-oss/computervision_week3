import { Noto_Sans_KR } from "next/font/google";
import "./globals.css";

const notoLines = Noto_Sans_KR({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-noto-sans-kr",
});

export const metadata = {
  title: "🎮 AI 체험관",
  description: "Realize Academy · 3주차 AI 체험관",
};

export default function RootLayout({ children }) {
  return (
    <html lang="ko" className={notoLines.variable}>
      <body className={notoLines.className}>{children}</body>
    </html>
  );
}
