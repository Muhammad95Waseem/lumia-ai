import Link from "next/link";
import { EmptyState } from "@/components/ui/EmptyState";
import { ROUTES } from "@/lib/routes";

export default function AppNotFound() {
  return (
    <EmptyState
      title="Page not found"
      message="The page you are looking for does not exist or has moved."
      action={<Link href={ROUTES.chat}>Go to Chatbox</Link>}
    />
  );
}
