import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // English lives at the root; other languages at /dv, /bn, /hi, /si, /ne.
  async rewrites() {
    return [{ source: "/", destination: "/en" }];
  },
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
