import { execSync } from "node:child_process";
import type { NextConfig } from "next";
import pkg from "./package.json";

// Static export: the whole app is plain HTML/JS/CSS in /out, which the Windows (Electron) and
// Android (Capacitor) apps load locally. There is no server — AI calls go straight to the provider.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

// Shown in Settings, so any installed copy can be matched to the code it was built from.
function commit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_BASE_PATH: basePath,
    NEXT_PUBLIC_APP_VERSION: pkg.version,
    NEXT_PUBLIC_BUILD_DATE: new Date().toISOString().slice(0, 10),
    NEXT_PUBLIC_BUILD_COMMIT: commit(),
  },
  ...(basePath ? { basePath } : {}),
};

export default nextConfig;
