import type { NextConfig } from "next";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getSecurityHeaders } from "./src/lib/security-headers";

const configDirectory = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(configDirectory, "..");
// Set only by the production workflow.  It makes an otherwise opaque Next.js
// deployment verifiable without exposing credentials or application data.
const releaseRevision = process.env.MEXO_BUILD_REVISION?.trim() || "local";

const nextConfig: NextConfig = {
  // The framework name and version are not information a visitor needs.
  poweredByHeader: false,
  // Production deploys build into a separate directory and atomically switch
  // the runtime .next symlink only after the staged build has passed checks.
  distDir: process.env.MEXO_BUILD_DIST_DIR?.trim() || ".next",
  // Revision is public release metadata, embedded at build time so the health
  // endpoint remains reliable even when systemd does not inherit build env.
  env: { MEXO_BUILD_REVISION: releaseRevision },
  // A staged production release may live below `.mexo-releases/`, where the
  // active `.next` symlink still points at the previous build. The deploy
  // workflow supplies an isolated tsconfig so Next checks this release's
  // generated route types instead of following that old symlink.
  typescript: {
    tsconfigPath: process.env.MEXO_BUILD_TSCONFIG?.trim() || "tsconfig.json",
  },
  outputFileTracingRoot: workspaceRoot,
  // Bundled into a server chunk, pdfjs looks for its worker file beside that chunk and finds none:
  // in a production build every PDF read failed (bond interest tables and issue letters showed as 0).
  // Loaded from node_modules it finds its own files.
  serverExternalPackages: ["pdfjs-dist"],
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Mexo-Revision", value: releaseRevision },
        ...getSecurityHeaders(process.env.NODE_ENV === "production"),
      ],
    },
  ],
  turbopack: {
    root: workspaceRoot,
  },
};

export default nextConfig;
