import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Self-contained server for the Docker image (see Dockerfile).
  output: 'standalone',
  cacheComponents: true,
  // Diagram checking (lib/diagrams.ts) loads Mermaid with a jsdom-backed DOMPurify at runtime;
  // bundling them would break their lazy diagram loaders.
  serverExternalPackages: ['mermaid', 'jsdom', 'dompurify'],
  // Uploads to /api/parse pass through proxy.ts, which buffers bodies (default cap 10 MB).
  experimental: { proxyClientMaxBodySize: '60mb' },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
