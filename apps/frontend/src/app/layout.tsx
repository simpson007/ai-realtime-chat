import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { AuthBootstrap } from '@/components/AuthBootstrap';
import "./globals.css";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "AI Chat Room",
  description: "A hybrid AI and human chat room",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className={inter.className}>
        <AuthBootstrap />
        {children}
      </body>
    </html>
  );
}
