// Pinned inputs of the snapshot build (TD 8.2, 8.6; PRD SBX-19). Everything marked UNVERIFIED is gate IG-8: it was not
// read from the package registry or the image, so the first run of `snapshot.yml` is its check. A wrong name or version
// makes the build fail loudly; nothing falls back to a guess.

/** Base runtime the build starts from. UNVERIFIED (IG-8): the runtime identifier of `@vercel/sandbox` 3.9.1. */
export const RUNTIME = "python3.13";

/** System packages, installed with `dnf` as root. UNVERIFIED (IG-8): Amazon Linux package names. */
export const SYSTEM_PACKAGES = ["java-21-amazon-corretto-devel", "gcc-c++"] as const;

/** Python packages for the supported "Python with NumPy and pandas" (PRD SBX-5). UNVERIFIED (IG-8): both versions come
 * from memory, not from the registry. Check: `python3 -m pip index versions numpy` (and pandas) for Python 3.13. */
export const PIP_PACKAGES = ["numpy==2.3.2", "pandas==2.3.2"] as const;

export const HARNESS_PATH = "/opt/lumia/harness.py";
export const WORK_ROOT = "/work";

export const BUILD_TIMEOUT_MS = 15 * 60 * 1000;
export const SELFTEST_TIMEOUT_MS = 5 * 60 * 1000;

/** What `app/sandbox.py` passes when it creates a sandbox from the snapshot (TD 8.2). The self-test creates its
 * sandbox with the same values, so it tests the artifact exactly as the API will use it. */
export const API_CREATION = {
  vcpus: 1,
  memoryMb: 2048,
  networkPolicy: "deny-all",
  persistent: false,
  executionTimeLimitSeconds: 180,
} as const;
