// ESLint flat config. Next's core-web-vitals + TypeScript presets, tuned so CI fails only on rules that catch
// real bugs (hooks called conditionally, unreachable/duplicate code, invalid JSX). Style and React Compiler
// advisories stay warnings until the backlog is worked down; run `npm run lint` to see them.
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "release/**",
    "android/**",
    "android-plugin/**",
    "dist-apk/**",
    "public/**",
    "test-results/**",
    "playwright-report/**",
    "next-env.d.ts",
  ]),
  {
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    rules: {
      // React Compiler advisories: worth fixing, but a large existing backlog; warnings until worked down.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/error-boundaries": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
  {
    // CommonJS by design (Electron main/preload, Node build scripts).
    files: ["**/*.cjs", "scripts/**", "electron/**"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
]);
