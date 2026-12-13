import type { Metadata } from "next";
import { cookies } from "next/headers";
import { readPortfolio } from "@/lib/position-updates";
import { requestBook } from "./preferences";
import { Chrome } from "./components/chrome";
import "./globals.css";
import "./positions.css";
import "./activity.css";
import "./safe.css";
import "./notifications.css";
import "./search.css";

export const metadata: Metadata = {
  title: { default: "ether.fi Borrow Monitor", template: "%s · ether.fi Borrow Monitor" },
  description: "Position health and borrowing activity for ether.fi Safes on Optimism Mainnet.",
  icons: { icon: "/brand/etherfi-icon.svg" },
};

export const dynamic = "force-dynamic";
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const { base, live } = readPortfolio();
  const { block } = live ?? base;
  const preference = (await cookies()).get("monitor-sidebar")?.value;
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#content">
          Skip to content
        </a>
        <Chrome
          block={block}
          labels={await requestBook()}
          preference={preference === "rail" || preference === "open" ? preference : "auto"}
        >
          <main className="main-shell" id="content">
            {children}
          </main>
        </Chrome>
      </body>
    </html>
  );
}
