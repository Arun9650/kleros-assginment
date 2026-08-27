import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    resolveAlias: {
      accounts: "./stub-empty.js",
    },
  },
};

export default nextConfig;
