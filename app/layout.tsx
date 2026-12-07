import type { Metadata } from "next";
import "./globals.css";
import { ToastProvider } from "@/components/ui/client";

export const metadata: Metadata = {
  title: { default: "MarketingHub", template: "%s · MarketingHub" },
  description: "AI-powered digital marketing management platform",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" />
      </head>
      <body className="min-h-screen font-sans">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
