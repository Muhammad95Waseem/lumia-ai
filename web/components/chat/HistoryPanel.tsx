"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { IconButton } from "@/components/ui/IconButton";
import {
  IconChevronLeft,
  IconChevronRight,
  IconPlus,
  IconSearch,
  IconSparkles,
} from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/Skeleton";
import { TextInput } from "@/components/ui/TextInput";
import { toErrorInfo } from "@/lib/chat/errors";
import { fetchHistoryPage, groupByRecency, searchHistory } from "@/lib/chat/history";
import type { SessionRow } from "@/lib/chat/types";
import { createClient } from "@/lib/supabase/browser";
import { useChat } from "@/lib/stores/chat";
import { toast } from "@/lib/stores/ui";
import { HistoryItem } from "./HistoryItem";
import { Menu } from "./Menu";
import { RememberDialog } from "./RememberDialog";
import { RenameDialog } from "./RenameDialog";
import styles from "./HistoryPanel.module.css";

type Props = {
  initialItems: SessionRow[];
  initialCursor: string | null;
  loadFailed: boolean;
  timezone: string;
  nowIso: string;
};

function newestFirst(rows: readonly SessionRow[]): SessionRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return [...byId.values()].sort((a, b) =>
    a.updatedAt === b.updatedAt ? b.id.localeCompare(a.id) : b.updatedAt.localeCompare(a.updatedAt),
  );
}

export function HistoryPanel({ initialItems, initialCursor, loadFailed, timezone, nowIso }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const collapsed = useChat((s) => s.historyCollapsed);
  const drawerOpen = useChat((s) => s.drawerOpen);
  const unread = useChat((s) => s.unread);
  const activeStore = useChat((s) => s.activeSessionId);
  const toggleCollapsed = useChat((s) => s.toggleHistory);
  const setDrawer = useChat((s) => s.setDrawer);
  const newChat = useChat((s) => s.newChat);

  const [more, setMore] = useState<{ items: SessionRow[]; cursor: string | null; loaded: boolean }>(
    { items: [], cursor: null, loaded: false },
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SessionRow[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<unknown>(null);
  const [renaming, setRenaming] = useState<SessionRow | null>(null);
  const [deleting, setDeleting] = useState<SessionRow | null>(null);
  const [remembering, setRemembering] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const searchId = useRef(0);
  const deleteBusy = useRef(false);

  const items = newestFirst([...initialItems, ...more.items]);
  const cursor = more.loaded ? more.cursor : initialCursor;
  const pathId = /^\/chat\/([^/]+)/.exec(pathname)?.[1] ?? null;
  const activeId = pathId ?? activeStore;

  const loadMore = () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    fetchHistoryPage(createClient(), cursor)
      .then((page) =>
        setMore((m) => ({
          items: [...m.items, ...page.items],
          cursor: page.nextCursor,
          loaded: true,
        })),
      )
      .catch((err: unknown) => setMoreError(err))
      .finally(() => setLoadingMore(false));
  };

  // Typing waits 300 ms, and an older answer never replaces a newer one.
  const onSearch = (text: string) => {
    setQuery(text);
    clearTimeout(timer.current);
    if (text.trim() === "") {
      searchId.current += 1;
      setResults(null);
      setSearching(false);
      setSearchError(null);
      return;
    }
    setSearching(true);
    timer.current = setTimeout(() => {
      searchId.current += 1;
      const id = searchId.current;
      const current = () => id === searchId.current;
      searchHistory(createClient(), text)
        .then((rows) => {
          if (!current()) return;
          setResults(rows);
          setSearchError(null);
        })
        .catch((err: unknown) => {
          if (current()) setSearchError(err);
        })
        .finally(() => {
          if (current()) setSearching(false);
        });
    }, 300);
  };

  const confirmDelete = () => {
    const target = deleting;
    if (!target || deleteBusy.current) return;
    deleteBusy.current = true;
    api<void>(`/v1/chat/sessions/${target.id}`, { method: "DELETE" })
      .then(() => {
        toast("success", "Chat deleted");
        setDeleting(null);
        setResults((r) => (r ? r.filter((x) => x.id !== target.id) : r));
        if (activeId === target.id) {
          newChat();
          router.replace("/chat");
        }
        router.refresh();
      })
      .catch((err: unknown) => toast("error", toErrorInfo(err).message))
      .finally(() => {
        deleteBusy.current = false;
      });
  };

  const groups = groupByRecency(items, nowIso, timezone);
  const renderItem = (row: SessionRow) => (
    <HistoryItem
      key={row.id}
      row={row}
      active={row.id === activeId}
      unread={unread[row.id] === true}
      timezone={timezone}
      onOpen={() => setDrawer(false)}
      onRename={setRenaming}
      onDelete={setDeleting}
    />
  );

  return (
    <>
      {drawerOpen ? (
        <div className={styles.scrim} onClick={() => setDrawer(false)} aria-hidden="true" />
      ) : null}
      <aside
        className={[
          styles.panel,
          collapsed ? styles.collapsed : "",
          drawerOpen ? styles.open : "",
        ].join(" ")}
        aria-label="Chat history"
        onKeyDown={(e: KeyboardEvent<HTMLElement>) => {
          if (e.key === "Escape" && drawerOpen) setDrawer(false);
        }}
      >
        <div className={styles.rail}>
          <IconButton
            label="Expand chat history"
            icon={<IconChevronRight size={20} />}
            variant="ghost"
            onClick={toggleCollapsed}
          />
          <Link href="/chat" className={styles.newIcon} aria-label="New Chat" onClick={newChat}>
            <IconPlus size={20} />
          </Link>
        </div>
        <div className={styles.full}>
          <div className={styles.header}>
            <h2 className={styles.heading}>ChatBox</h2>
            <Menu
              label="Chat history options"
              icon={<MoreHorizontal size={18} aria-hidden="true" />}
              items={[
                {
                  label: "What Lumia remembers",
                  icon: <IconSparkles size={16} />,
                  onSelect: () => setRemembering(true),
                },
              ]}
            />
            <IconButton
              label="Collapse chat history"
              icon={<IconChevronLeft size={20} />}
              variant="ghost"
              onClick={toggleCollapsed}
            />
          </div>
          <Link href="/chat" className={styles.newChat} onClick={newChat}>
            <IconPlus size={18} /> New Chat
          </Link>
          <div className={styles.search}>
            <span className={styles.searchIcon}>
              <IconSearch size={16} />
            </span>
            <TextInput
              type="search"
              aria-label="Search chats"
              placeholder="Search chats"
              value={query}
              onChange={(e) => onSearch(e.target.value)}
            />
          </div>

          <div className={styles.list}>
            {loadFailed && items.length === 0 ? (
              <ErrorState
                error={new Error("history_load_failed")}
                onRetry={() => router.refresh()}
              />
            ) : results !== null || searching ? (
              searching && results === null ? (
                <Skeletons />
              ) : searchError ? (
                <ErrorState error={searchError} onRetry={() => onSearch(query)} />
              ) : results && results.length === 0 ? (
                <EmptyState
                  title="No chats match"
                  message="Try another word from the title or the conversation."
                />
              ) : (
                <ul className={styles.ul}>{(results ?? []).map(renderItem)}</ul>
              )
            ) : items.length === 0 ? (
              <EmptyState
                title="No conversations yet"
                message="No chats yet. Ask Lumia something."
              />
            ) : (
              <>
                {groups.map((g) => (
                  <section key={g.id} aria-label={g.label}>
                    <h3 className={styles.group}>{g.label}</h3>
                    <ul className={styles.ul}>{g.rows.map(renderItem)}</ul>
                  </section>
                ))}
                {moreError ? <ErrorState error={moreError} onRetry={loadMore} /> : null}
                {cursor ? (
                  <div className={styles.moreRow}>
                    <Button variant="secondary" size="sm" onClick={loadMore} loading={loadingMore}>
                      Load more
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </aside>

      <RenameDialog row={renaming} onClose={() => setRenaming(null)} />
      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Delete “${deleting.title}”?` : "Delete chat?"}
        message="This removes its messages and any temporary task or quiz created from it. Courses created from this chat will be kept."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      />
      <RememberDialog
        open={remembering}
        onClose={() => setRemembering(false)}
        timezone={timezone}
      />
    </>
  );
}

function Skeletons() {
  return (
    <div className={styles.skeletons} aria-busy="true">
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} height={52} radius={18} />
      ))}
    </div>
  );
}
