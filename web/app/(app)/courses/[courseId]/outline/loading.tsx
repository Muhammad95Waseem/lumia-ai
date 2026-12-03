import { Skeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading outline"
      style={{ display: "flex", flexDirection: "column", gap: 16 }}
    >
      <Skeleton width={360} height={40} radius={12} />
      <Skeleton height={320} radius={24} />
    </div>
  );
}
