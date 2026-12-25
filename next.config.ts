import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: [],
  experimental: {
    serverActions: {
      bodySizeLimit: "1.1gb",
    },
    // Unused until middleware/proxy is added; kept above the 1 GB upload cap so a
    // later proxy cannot silently truncate a large screen recording.
    middlewareClientMaxBodySize: "1.1gb",
  },
};

export default nextConfig;
