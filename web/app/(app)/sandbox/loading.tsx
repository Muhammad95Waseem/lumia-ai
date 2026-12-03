import { Skeleton } from "@/components/ui/Skeleton";

export default function SandboxLoading() {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0, 480px) minmax(0, 1fr)",
        gap: 18,
        height: "100%",
        padding: "var(--s4) 0",
      }}
      aria-busy="true"
    >
      <Skeleton height="100%" radius={28} />
      <Skeleton height="100%" radius={28} />
    </div>
  );
}
