import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

/*
 * Two suites, each with the time zone it was written for:
 *  - src/**: unit tests next to the code. Server-local time must never leak
 *    into the site-time logic, so they run in UTC.
 *  - tests/**: the behaviour suite tracked in docs/TESTING.md, run on UK time
 *    (the house's clock). Tests that need another zone set process.env.TZ
 *    themselves and restore it afterwards.
 */
export default defineConfig({
  resolve: { alias },
  test: {
    environment: "node",
    projects: [
      {
        resolve: { alias },
        test: { name: "unit", include: ["src/**/*.test.ts"], environment: "node", env: { TZ: "UTC" } },
      },
      {
        resolve: { alias },
        test: { name: "suite", include: ["tests/**/*.test.ts"], environment: "node", env: { TZ: "Europe/London" } },
      },
    ],
  },
});
