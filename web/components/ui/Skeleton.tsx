import type { CSSProperties } from "react";
import styles from "./Skeleton.module.css";

/** Decorative placeholder. The surrounding region should carry aria-busy and a status message. */
export function Skeleton({
  width,
  height,
  radius,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
}) {
  const style: CSSProperties = {};
  if (width !== undefined) style.width = width;
  if (height !== undefined) style.height = height;
  if (radius !== undefined) style.borderRadius = radius;
  return <span className={styles.skeleton} style={style} aria-hidden="true" />;
}
