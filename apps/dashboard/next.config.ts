import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The dashboard talks only to the Rinmukti API (one process owns the database).
  poweredByHeader: false,
};

export default nextConfig;
