import type { NextConfig } from "next";

// Static export: the whole app is plain HTML/JS/CSS in /out, which the Windows (Electron) and
// Android (Capacitor) apps load locally. There is no server — AI calls go straight to the provider.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
  ...(basePath ? { basePath } : {}),
};

export default nextConfig;
