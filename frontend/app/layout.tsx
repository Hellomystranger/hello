import type { Metadata } from "next";
import "./globals.css";
import PresenceProvider from "../components/PresenceProvider";

export const metadata: Metadata = {
  title: "HelloStranger - Anonymous Random Text Chat",
  description: "Meet people around the world through private, anonymous random text conversations.",
  metadataBase: new URL("https://hellostranger.chat"),
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning data-theme="light">
      <body>
        <PresenceProvider />
        {children}
      </body>
    </html>
  );
}
