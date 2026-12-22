// Filled in by next.config.ts at build time, so every build can be told apart.
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "dev";
export const BUILD_DATE = process.env.NEXT_PUBLIC_BUILD_DATE || "";
export const BUILD_COMMIT = process.env.NEXT_PUBLIC_BUILD_COMMIT || "";

export function buildLabel(): string {
  const date = BUILD_DATE && new Date(`${BUILD_DATE}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return [`Version ${APP_VERSION}`, date && `built ${date}`, BUILD_COMMIT].filter(Boolean).join(" · ");
}
