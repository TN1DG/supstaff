import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server in .next/standalone (server.js + only the
  // node_modules it actually uses) — this is what the Docker image ships.
  // Vercel ignores this setting, so the same code still deploys there.
  output: "standalone",
  // @react-pdf/renderer ships its own bundled deps and font/hyphenation data
  // that don't play well with bundlers — load it at runtime from node_modules.
  serverExternalPackages: ["@react-pdf/renderer"],
};

export default nextConfig;
