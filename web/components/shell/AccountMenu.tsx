"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { DeleteAccountDialog } from "@/components/shell/DeleteAccountDialog";
import { ProfileModal } from "@/components/shell/ProfileModal";
import { ThemeToggle } from "@/components/shell/ThemeToggle";
import { Avatar } from "@/components/ui/Avatar";
import { IconLogout, IconSettings, IconTrash } from "@/components/ui/icons";
import { logout } from "@/lib/logout";
import { useUi } from "@/lib/stores/ui";
import styles from "./AccountMenu.module.css";

export type ShellUser = {
  email: string;
  firstName: string;
  lastName: string;
  fullName: string;
  timezone: string;
};

const ITEMS = '[role="menuitem"]';

/**
 * Account control and menu. Items: Profile, Theme, Logout, Delete Account. PRD 6.2 lists exactly
 * Logout and Delete Account; Profile and Theme are additions (recorded in NOTES.md, Change requests).
 */
export function AccountMenu({ user, variant }: { user: ShellUser; variant: "side" | "compact" }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const syncTheme = useUi((s) => s.syncTheme);

  useEffect(() => syncTheme(), [syncTheme]);
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>(ITEMS)?.focus();
    function onPointerDown(e: PointerEvent): void {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") items[(i + 1) % items.length]?.focus();
    else if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length]?.focus();
    else if (e.key === "Home") items[0]?.focus();
    else if (e.key === "End") items[items.length - 1]?.focus();
    else if (e.key === "Escape") {
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === "Tab") setOpen(false);
    else return;
    if (e.key !== "Tab") e.preventDefault();
  }

  function onTriggerKeyDown(e: KeyboardEvent<HTMLButtonElement>): void {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
    }
  }

  async function onLogout(): Promise<void> {
    setOpen(false);
    setLoggingOut(true);
    await logout();
  }

  return (
    <div ref={rootRef} className={styles.root}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${user.fullName}`}
        title={user.fullName}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
      >
        <Avatar name={user.fullName} size={44} />
        {variant === "side" ? <span className={styles.name}>{user.fullName}</span> : null}
      </button>

      {open ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Account"
          className={`${styles.menu} ${variant === "side" ? styles.side : styles.below}`}
          onKeyDown={onMenuKeyDown}
        >
          <p className={styles.who} role="presentation">
            <span className={styles.whoName}>{user.fullName}</span>
            <span className={styles.whoEmail}>{user.email}</span>
          </p>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={styles.item}
            onClick={() => {
              setOpen(false);
              setProfileOpen(true);
            }}
          >
            <IconSettings size={18} />
            <span>Profile</span>
          </button>
          <ThemeToggle className={styles.item ?? ""} />
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={styles.item}
            disabled={loggingOut}
            onClick={() => void onLogout()}
          >
            <IconLogout size={18} />
            <span>Logout</span>
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={`${styles.item} ${styles.danger}`}
            onClick={() => {
              setOpen(false);
              setDeleteOpen(true);
            }}
          >
            <IconTrash size={18} />
            <span>Delete Account</span>
          </button>
        </div>
      ) : null}

      <ProfileModal
        open={profileOpen}
        user={user}
        onClose={() => {
          setProfileOpen(false);
          triggerRef.current?.focus();
        }}
      />
      <DeleteAccountDialog
        open={deleteOpen}
        email={user.email}
        onClose={() => {
          setDeleteOpen(false);
          triggerRef.current?.focus();
        }}
      />
    </div>
  );
}
