import type { ReactNode } from "react";
import { BottomNav } from "@/components/shell/BottomNav";
import { MobileHeader } from "@/components/shell/MobileHeader";
import { SessionExpiredModal } from "@/components/shell/SessionExpiredModal";
import { Sidebar } from "@/components/shell/Sidebar";
import { SkipLink } from "@/components/shell/SkipLink";
import { TimezoneSync } from "@/components/shell/TimezoneSync";
import { Toaster } from "@/components/ui/Toaster";
import { requireUser } from "@/lib/session";
import styles from "./layout.module.css";

// Authenticated pages are never cached or prerendered (NAV-L2); requireUser reads cookies anyway.
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const fullName = `${user.firstName} ${user.lastName}`.trim() || user.email;
  const shellUser = {
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    fullName,
    timezone: user.timezone,
  };
  return (
    <div className={styles.app}>
      <SkipLink />
      <Sidebar user={shellUser} />
      <MobileHeader user={shellUser} />
      <main id="main" className={styles.main} tabIndex={-1}>
        {children}
      </main>
      <BottomNav />
      <Toaster />
      <TimezoneSync profileTimezone={user.timezone} />
      <SessionExpiredModal />
    </div>
  );
}
