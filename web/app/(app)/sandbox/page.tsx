import { SandboxLoader } from "@/components/sandbox/SandboxLoader";

// The active task belongs to the user's session on the API, so the Client Component below loads it with the token.
export default function SandboxPage() {
  return <SandboxLoader />;
}
