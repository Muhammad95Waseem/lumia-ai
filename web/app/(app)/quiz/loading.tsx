import { Skeleton } from "@/components/ui/Skeleton";

export default function QuizLoading() {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr) minmax(0, 360px)",
        gap: 18,
        padding: "var(--s6) 0",
      }}
      aria-busy="true"
    >
      <Skeleton height={520} radius={28} />
      <Skeleton height={520} radius={28} />
    </div>
  );
}
