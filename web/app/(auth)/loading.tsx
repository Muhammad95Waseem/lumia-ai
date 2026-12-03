import { Spinner } from "@/components/ui/Spinner";

export default function AuthLoading() {
  return (
    <div aria-busy="true">
      <Spinner label="Loading" />
    </div>
  );
}
