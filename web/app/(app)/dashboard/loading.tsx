import { Skeleton } from "@/components/ui/Skeleton";
import styles from "@/components/dashboard/dashboard.module.css";

export default function Loading() {
  return (
    <div className={styles.page} aria-busy="true" aria-label="Loading dashboard">
      <Skeleton width={320} height={64} radius={20} />
      <div className={styles.grid}>
        {[0, 1, 2, 3].map((item) => (
          <Skeleton key={item} height={300} radius={28} />
        ))}
      </div>
    </div>
  );
}
