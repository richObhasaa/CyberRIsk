import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import BackendStartupGate from "./components/BackendStartupGate";
import NavbarWrapper from "./components/NavbarWrapper";
import { NavbarProvider } from "@/app/context/NavbarContext";
import { OrgProvider } from "@/app/context/OrgContext";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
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
    <html lang="en" className="dark">
      <body className={`${inter.variable} font-inter antialiased bg-[#020403] text-white`}>
        <BackendStartupGate>
          <OrgProvider>
            <NavbarProvider>
              <NavbarWrapper />
              {children}
            </NavbarProvider>
          </OrgProvider>
        </BackendStartupGate>
      </body>
    </html>
  );
}