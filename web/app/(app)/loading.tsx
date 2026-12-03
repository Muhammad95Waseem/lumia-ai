import { Skeleton } from "@/components/ui/Skeleton";
import { Spinner } from "@/components/ui/Spinner";

export default function AppLoading() {
  return (
    <div aria-busy="true" style={{ display: "grid", gap: 16 }}>
      <Spinner label="Loading" />
      <Skeleton height={36} width="40%" radius={12} />
      <Skeleton height={160} radius={28} />
    </div>
  );
}
