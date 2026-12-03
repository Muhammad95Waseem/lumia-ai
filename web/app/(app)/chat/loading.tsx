import { Skeleton } from "@/components/ui/Skeleton";

export default function ChatLoading() {
  return (
    <div
      style={{
        display: "grid",
        justifyItems: "center",
        alignContent: "center",
        gap: "var(--s4)",
        flex: 1,
      }}
      aria-busy="true"
    >
      <Skeleton width={150} height={120} radius={24} />
      <Skeleton width={260} height={48} radius={16} />
      <Skeleton width="min(780px, 100%)" height={96} radius={30} />
    </div>
  );
}
