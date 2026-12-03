import { Skeleton } from "@/components/ui/Skeleton";
import styles from "@/components/courses/CourseLibrary.module.css";

export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading courses">
      <Skeleton width={180} height={36} radius={12} />
      <ul className={styles.grid} style={{ marginTop: 24 }}>
        {[0, 1, 2, 3].map((item) => (
          <li key={item} className={styles.cell}>
            <Skeleton height={188} radius={24} />
          </li>
        ))}
      </ul>
    </div>
  );
}
