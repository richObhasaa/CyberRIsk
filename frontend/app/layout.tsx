import type { Metadata } from "next";
import { Plus_Jakarta_Sans, Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import BackendStartupGate from "./components/BackendStartupGate";
import { AppShell } from "./components/AppShell";
import { OrgProvider } from "@/app/context/OrgContext";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["600", "700"],
  variable: "--font-plus-jakarta",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Assetra — Evidence-Driven Cybersecurity Risk & Audit Platform",
  description:
    "Assess, verify, and manage organizational cybersecurity risk with evidence-driven audits and multi-tenant governance.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`dark ${plusJakarta.variable} ${inter.variable} ${jetbrainsMono.variable}`}
    >
      <body className="font-sans antialiased bg-[#020403] text-[#F3F4F6]">
        <BackendStartupGate>
          <OrgProvider>
            <AppShell>{children}</AppShell>
          </OrgProvider>
        </BackendStartupGate>
      </body>
    </html>
  );
}
