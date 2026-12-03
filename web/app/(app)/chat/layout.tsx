import type { ReactNode } from "react";
import { HistoryPanel } from "@/components/chat/HistoryPanel";
import { fetchHistoryPage } from "@/lib/chat/history";
import type { SessionRow } from "@/lib/chat/types";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import styles from "./layout.module.css";

// The history panel sits beside the global sidebar. Its first page is read through RLS with the cookie session;
// later pages and every write come from the browser (TD 6.4).
export default async function ChatLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  let items: SessionRow[] = [];
  let nextCursor: string | null = null;
  let loadFailed = false;
  try {
    const page = await fetchHistoryPage(await createClient(), null);
    items = page.items;
    nextCursor = page.nextCursor;
  } catch {
    loadFailed = true; // the panel shows its own error state; the conversation still works
  }
  return (
    <div className={styles.layout}>
      <HistoryPanel
        initialItems={items}
        initialCursor={nextCursor}
        loadFailed={loadFailed}
        timezone={user.timezone}
        nowIso={new Date().toISOString()}
      />
      <div className={styles.main}>{children}</div>
    </div>
  );
}
