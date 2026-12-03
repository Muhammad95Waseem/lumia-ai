"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isActive, NAV_ITEMS } from "@/components/shell/nav";
import { cx } from "@/components/ui/cx";
import styles from "./BottomNav.module.css";

/** Mobile: all six destinations and the active indicator are preserved (NAV-10). */
export function BottomNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Primary" className={styles.bar}>
      <ul className={styles.list}>
        {NAV_ITEMS.map(({ href, label, Icon }) => {
          const active = isActive(pathname, href);
          return (
            <li key={href} className={styles.item}>
              <Link
                href={href}
                className={cx(styles.link, active && styles.active)}
                {...(active ? { "aria-current": "page" as const } : {})}
              >
                <Icon size={24} />
                <span>{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
