import { Skeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading course"
      style={{ display: "flex", flexDirection: "column", gap: 16 }}
    >
      <Skeleton width={320} height={40} radius={12} />
      <Skeleton height={420} radius={28} />
      <Skeleton height={48} radius={999} />
    </div>
  );
}
