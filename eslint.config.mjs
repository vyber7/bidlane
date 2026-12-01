import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.cjs"],
    rules: {
      // CommonJS scripts use require() by design.
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    files: ["app/**/*.{js,jsx,mjs,ts,tsx}", "server/**/*.{js,jsx,mjs,ts,tsx}"],
    ignores: ["server/realtime/pusher-*-transport.ts"],
    rules: {
      // Real-time updates go through the event channel in server/realtime.
      // Only its Pusher transports talk to Pusher.
      "no-restricted-imports": ["error", {
        paths: [{
          name: "zod",
          message: "Import z from @/app/schemas/zod, which turns off zod's eval probe for our Content Security Policy.",
        }],
        patterns: [{
          group: ["pusher", "pusher/*", "pusher-js", "pusher-js/*"],
          message: "Publish with server/realtime/server or subscribe with server/realtime/client instead.",
        }, {
          group: ["zod/*"],
          message: "Import z from @/app/schemas/zod, which turns off zod's eval probe for our Content Security Policy.",
        }],
      }],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "prisma/v8/contract.d.ts",
    // Agent skills are copied in from installed packages by `prisma skills sync`.
    ".agents/skills/**",
    ".claude/skills/**",
    ".cursor/skills/**",
    ".devin/skills/**",
  ]),
]);
