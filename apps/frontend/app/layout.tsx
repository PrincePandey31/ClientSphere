import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ClientSphere",
  description: "CRM and intelligent sales automation"
};

export default function RootLayout({
  children
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
