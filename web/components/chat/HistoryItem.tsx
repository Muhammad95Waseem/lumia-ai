"use client";

import Link from "next/link";
import { IconEdit, IconTrash } from "@/components/ui/icons";
import { MoreHorizontal } from "lucide-react";
import { Chip } from "@/components/ui/Chip";
import { formatLocal } from "@/lib/format";
import type { SessionRow } from "@/lib/chat/types";
import { Menu } from "./Menu";
import styles from "./HistoryItem.module.css";

export function HistoryItem({
  row,
  active,
  unread,
  timezone,
  onOpen,
  onRename,
  onDelete,
}: {
  row: SessionRow;
  active: boolean;
  unread: boolean;
  timezone: string;
  onOpen: () => void;
  onRename: (row: SessionRow) => void;
  onDelete: (row: SessionRow) => void;
}) {
  return (
    <li className={active ? `${styles.item} ${styles.active}` : styles.item}>
      <Link
        href={`/chat/${row.id}`}
        className={styles.link}
        aria-current={active ? "page" : undefined}
        onClick={onOpen}
      >
        <span className={styles.title}>{row.title}</span>
        <span className={styles.meta}>
          <time dateTime={row.updatedAt} title={formatLocal(row.updatedAt, timezone, "datetime")}>
            {formatLocal(row.updatedAt, timezone, "relative")}
          </time>
          {unread ? <Chip tone="sun">Ready</Chip> : null}
        </span>
      </Link>
      <Menu
        label={`Actions for ${row.title}`}
        icon={<MoreHorizontal size={18} aria-hidden="true" />}
        items={[
          { label: "Rename", icon: <IconEdit size={16} />, onSelect: () => onRename(row) },
          {
            label: "Delete",
            icon: <IconTrash size={16} />,
            danger: true,
            onSelect: () => onDelete(row),
          },
        ]}
      />
    </li>
  );
}
