"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AccountMenu, type ShellUser } from "@/components/shell/AccountMenu";
import { LumiaLogo } from "@/components/shell/LumiaLogo";
import { isActive, NAV_ITEMS } from "@/components/shell/nav";
import { IconChevronLeft, IconChevronRight } from "@/components/ui/icons";
import { cx } from "@/components/ui/cx";
import { ROUTES } from "@/lib/routes";
import { useUi } from "@/lib/stores/ui";
import styles from "./Sidebar.module.css";

/** Desktop: 88 px rail with labels. Tablet: 72 px icon rail, expandable. Hidden on mobile, where
 * BottomNav takes over. The navigation region scrolls on its own on short screens (NAV-7). */
export function Sidebar({ user }: { user: ShellUser }) {
  const pathname = usePathname();
  const expanded = useUi((s) => s.sidebarOpen);
  const setExpanded = useUi((s) => s.setSidebarOpen);

  return (
    <aside className={cx("glass", styles.sidebar)} {...(expanded ? { "data-expanded": "" } : {})}>
      <Link href={ROUTES.chat} className={styles.logo} aria-label="Lumia AI, go to Chatbox">
        <LumiaLogo size={44} showWordmark={false} />
      </Link>
      <nav aria-label="Primary" className={styles.nav}>
        <ul className={styles.list}>
          {NAV_ITEMS.map(({ href, label, Icon }) => {
            const active = isActive(pathname, href);
            return (
              <li key={href}>
                <Link
                  href={href}
                  className={cx(styles.link, active && styles.active)}
                  data-tip={label}
                  {...(active ? { "aria-current": "page" as const } : {})}
                >
                  <Icon size={22} />
                  <span className={styles.label}>{label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <button
        type="button"
        className={styles.expand}
        aria-expanded={expanded}
        aria-label={expanded ? "Collapse navigation" : "Expand navigation"}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? <IconChevronLeft size={18} /> : <IconChevronRight size={18} />}
      </button>
      <div className={styles.account}>
        <AccountMenu user={user} variant="side" />
      </div>
    </aside>
  );
}
