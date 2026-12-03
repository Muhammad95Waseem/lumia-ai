"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/Button";
import { MSG } from "@/lib/messages";

export default function AuthError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("auth_route_error", error.digest ?? "no-digest");
  }, [error]);
  return (
    <div role="alert">
      <h1>Something went wrong</h1>
      <p>{MSG.generic}</p>
      <p>
        <Button variant="primary" onClick={() => reset()}>
          Try again
        </Button>{" "}
        <Link href="/login">Back to login</Link>
      </p>
    </div>
  );
}
