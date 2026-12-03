import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const PUBLIC_VARS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_API_URL",
] as const;
const SERVER_VARS = ["WORKFLOW_START_SECRET", "API_INTERNAL_URL", "INTERNAL_API_SECRET"] as const;

/** Names only, never values, so a build log cannot leak a secret (TD 9.6). */
function validateEnv(phase: string): void {
  const problems: string[] = [];
  for (const name of [...PUBLIC_VARS, ...SERVER_VARS]) {
    if (!process.env[name]) problems.push(`${name} is missing`);
  }
  if (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_secret_")) {
    problems.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a secret key");
  }
  if (problems.length === 0) return;
  const message = `Invalid environment: ${problems.join("; ")}`;
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    console.warn(message);
    return;
  }
  throw new Error(message);
}

// withWorkflow compiles the "use workflow" / "use step" directives of web/workflows/** (IG-7). It returns a
// config function, so the environment check runs first and then delegates.
const withWorkflowConfig = withWorkflow({
  reactStrictMode: true,
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
} satisfies NextConfig);

export default function config(
  phase: string,
  context: { defaultConfig: NextConfig },
): Promise<NextConfig> {
  validateEnv(phase);
  return withWorkflowConfig(phase, context);
}
