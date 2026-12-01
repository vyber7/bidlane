import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Layer import directions (see docs/adr/0001-four-code-layers.md):
//   domain  imports no other layer, except type-only imports of the Prisma contract
//   data    (prisma/) imports domain only
//   server  imports domain and data
//   app     (app/, proxy.ts) imports domain and server, never data
// Tests may import across layers for setup, so the layer rules skip them.
//
// A file-scoped `no-restricted-imports` replaces the options of any earlier
// block, so every layer block repeats the Pusher and zod restrictions.
const zodMessage = "Import z from @/domain/schemas/zod, which turns off zod's eval probe for our Content Security Policy.";
const sharedRestrictions = {
  paths: [{ name: "zod", message: zodMessage }],
  patterns: [{
    group: ["pusher", "pusher/*", "pusher-js", "pusher-js/*"],
    message: "Publish with server/realtime/server or subscribe with server/realtime/client instead.",
  }, {
    group: ["zod/*"],
    message: zodMessage,
  }],
};

// Matches a layer folder through the @/ alias or a relative path, including
// ./ from root files such as proxy.ts.
const layer = (name, rest = "") => `^(@/|\\./|(\\.\\./)+)${name}(/${rest}|$)`;
const restrictImports = (...layerPatterns) => ["error", {
  paths: sharedRestrictions.paths,
  patterns: [...sharedRestrictions.patterns, ...layerPatterns],
}];
// The Pusher transports may import Pusher but keep the layer rules and the zod rule.
const restrictImportsAllowingPusher = (...layerPatterns) => ["error", {
  paths: sharedRestrictions.paths,
  patterns: [...sharedRestrictions.patterns.filter(({ group }) => !group.includes("pusher")), ...layerPatterns],
}];

const serverLayerRule = {
  regex: layer("app"),
  message: "The server layer imports only domain/ and prisma/. Move the code you need into server/ or domain/.",
};

const testFiles = ["**/*.test.{ts,tsx}"];
const realtimeTransports = ["server/realtime/pusher-*-transport.ts"];
const contract = "v8/contract(\\.d)?(\\.ts)?$";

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
    files: ["{app,domain,server,prisma}/**/*.{js,jsx,mjs,ts,tsx}", "proxy.ts"],
    ignores: realtimeTransports,
    rules: {
      // Real-time updates go through the event channel in server/realtime.
      // Only its Pusher transports talk to Pusher.
      "no-restricted-imports": ["error", sharedRestrictions],
    },
  },
  {
    files: ["domain/**/*.{js,jsx,mjs,ts,tsx}"],
    ignores: testFiles,
    rules: {
      "no-restricted-imports": restrictImports({
        regex: layer("(app|server)"),
        message: "The domain layer is pure and client-safe. Move the code you need into domain/, or have the server layer pass the value in.",
      }, {
        regex: layer("prisma", `(?!${contract})`),
        message: "The domain layer may import only types from the Prisma contract (@/prisma/v8/contract.d). Move the code you need into domain/.",
      }),
      // Stored row types are defined by the contract, so domain may import its types.
      "@typescript-eslint/no-restricted-imports": ["error", {
        patterns: [{
          regex: layer("prisma", contract),
          allowTypeImports: true,
          message: "The domain layer may import only types from the Prisma contract. Use `import type`.",
        }],
      }],
    },
  },
  {
    files: ["prisma/**/*.{js,jsx,mjs,ts,tsx}"],
    ignores: testFiles,
    rules: {
      "no-restricted-imports": restrictImports({
        regex: layer("(app|server)"),
        message: "The data layer (prisma/) may import only the domain layer. Move shared types and pure helpers into domain/, or have the server layer pass the value in.",
      }),
    },
  },
  {
    files: ["server/**/*.{js,jsx,mjs,ts,tsx}"],
    ignores: [...testFiles, ...realtimeTransports],
    rules: {
      "no-restricted-imports": restrictImports(serverLayerRule),
    },
  },
  {
    files: realtimeTransports,
    rules: {
      "no-restricted-imports": restrictImportsAllowingPusher(serverLayerRule),
    },
  },
  {
    files: ["app/**/*.{js,jsx,mjs,ts,tsx}", "proxy.ts"],
    ignores: testFiles,
    rules: {
      "no-restricted-imports": restrictImports({
        regex: layer("prisma"),
        message: "App code never imports the data layer. Use a query in server/queries, a server command, the repository entry points in server/platform, or a type from domain/.",
      }),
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
