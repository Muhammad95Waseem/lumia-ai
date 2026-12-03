import type { CSSProperties } from "react";
import styles from "./Avatar.module.css";

/** Initials from the first letters of the first two words, Unicode-safe. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map((w) => [...w][0] ?? "");
  return letters.join("").toLocaleUpperCase() || "?";
}

export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  const style: CSSProperties = { width: size, height: size, fontSize: Math.round(size * 0.34) };
  return (
    <span className={styles.avatar} style={style} role="img" aria-label={name}>
      {initialsOf(name)}
    </span>
  );
}
