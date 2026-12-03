import type { Metadata } from "next";
import { LoginForm, type LoginNotice } from "@/components/auth/LoginForm";

export const metadata: Metadata = { title: "Log in" };

type Search = {
  next?: string;
  verified?: string;
  expired?: string;
  reset?: string;
  error?: string;
};

function noticeOf(s: Search): LoginNotice | undefined {
  if (s.verified === "1") return "verified";
  if (s.reset === "1") return "reset";
  if (s.expired === "1") return "expired";
  if (s.error === "link") return "link";
  return undefined;
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  return (
    <LoginForm
      next={typeof search.next === "string" ? search.next : undefined}
      notice={noticeOf(search)}
    />
  );
}
