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

// HTTP is decided only in app/ (see ADR 0001). Commands and queries report
// typed outcomes, and the route adapter maps them to HTTP.
const httpMessage = "The server layer does not decide HTTP. Return a typed outcome ({ ok: false, reason }) and map it to a response with the route adapter (app/api/route-adapter).";
const httpRestrictions = [
  // Building responses.
  "NewExpression[callee.name=/^(Next)?Response$/]",
  "MemberExpression[object.name=/^(Next)?Response$/]",
  // Errors and outcomes that carry an HTTP status.
  "ClassDeclaration[superClass] TSParameterProperty Identifier[name=/^(http)?status(Code)?$/i]",
  "ClassDeclaration[superClass] PropertyDefinition[key.name=/^(http)?status(Code)?$/i]",
  "Property[key.name=/^(http)?status(Code)?$/i] > Literal[raw=/^[1-5]\\d\\d$/]",
  "PropertyDefinition[key.name=/^(http)?status(Code)?$/i] > Literal[raw=/^[1-5]\\d\\d$/]",
  "AssignmentExpression[left.property.name=/^(http)?status(Code)?$/i] > Literal[raw=/^[1-5]\\d\\d$/]",
].map((selector) => ({ selector, message: httpMessage }));
// Branching on a status someone else answered with.
const statusHandlingRestriction = {
  selector: "BinaryExpression[left.property.name=/^status(Code)?$/] > Literal.right[raw=/^[1-5]\\d\\d$/]",
  message: httpMessage,
};
const nextServerRestriction = { regex: "^next/server(\\.js)?$", message: httpMessage };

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
      "no-restricted-imports": restrictImports(serverLayerRule, nextServerRestriction),
    },
  },
  {
    files: realtimeTransports,
    rules: {
      "no-restricted-imports": restrictImportsAllowingPusher(serverLayerRule, nextServerRestriction),
    },
  },
  {
    files: ["server/**/*.{js,jsx,mjs,ts,tsx}"],
    ignores: testFiles,
    rules: {
      "no-restricted-syntax": ["error", ...httpRestrictions, statusHandlingRestriction],
    },
  },
  {
    // The email provider adapter is an HTTP client, so it reads the provider's statuses.
    files: ["server/email/resend-email.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...httpRestrictions],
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
    // .agents/skills holds the only copy; the other agents' skills folders are
    // symlinks to it, so sync writes through them to the same files.
    ".agents/skills/**",
    ".claude/skills/**",
    ".cursor/skills/**",
    ".devin/skills/**",
  ]),
]);
