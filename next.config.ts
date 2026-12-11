import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cloudflare Pages static hosting (migration 2026-12-11).
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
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
