import type { Metadata } from "next";
import { ConfirmEmail } from "@/components/auth/ConfirmEmail";

export const metadata: Metadata = { title: "Confirm your email", referrer: "no-referrer" };

export default function ConfirmEmailPage() {
  return <ConfirmEmail />;
}
