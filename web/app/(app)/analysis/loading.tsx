import { Skeleton } from "@/components/ui/Skeleton";
import styles from "@/components/analysis/analysis.module.css";

export default function Loading() {
  return (
    <div className={styles.page} aria-busy="true" aria-label="Loading analysis">
      <div className={styles.top}>
        <Skeleton height={340} radius={28} />
        <Skeleton height={340} radius={28} />
      </div>
      <Skeleton height={380} radius={28} />
    </div>
  );
}
