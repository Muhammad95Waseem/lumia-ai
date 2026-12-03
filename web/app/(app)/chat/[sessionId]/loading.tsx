import { Skeleton } from "@/components/ui/Skeleton";

export default function ChatSessionLoading() {
  return (
    <div
      style={{
        display: "grid",
        alignContent: "end",
        gap: "var(--s5)",
        flex: 1,
        width: "min(780px, 100%)",
        margin: "0 auto",
      }}
      aria-busy="true"
    >
      <Skeleton width="55%" height={48} radius={24} />
      <Skeleton height={120} radius={22} />
      <Skeleton height={96} radius={30} />
    </div>
  );
}
