import Link from "next/link";
import { AccountMenu, type ShellUser } from "@/components/shell/AccountMenu";
import { LumiaLogo } from "@/components/shell/LumiaLogo";
import { ROUTES } from "@/lib/routes";
import styles from "./MobileHeader.module.css";

/** Mobile only: logo and the account avatar button (NAV-10). */
export function MobileHeader({ user }: { user: ShellUser }) {
  return (
    <header className={styles.header}>
      <Link href={ROUTES.chat} className={styles.logo} aria-label="Lumia AI, go to Chatbox">
        <LumiaLogo size={36} />
      </Link>
      <div className={styles.account}>
        <AccountMenu user={user} variant="compact" />
      </div>
    </header>
  );
}
