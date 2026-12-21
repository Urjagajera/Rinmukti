import type { NextConfig } from "next";
import { maxUploadMb } from "./lib/limits";

const nextConfig: NextConfig = {
  // The dashboard talks only to the Rinmukti API (one process owns the database).
  poweredByHeader: false,
  // No floating development badge (keeps screenshots and demos clean).
  devIndicators: false,
  // Invoice uploads go through a server action: allow the configured file size plus form overhead.
  experimental: { serverActions: { bodySizeLimit: `${Math.ceil(maxUploadMb() + 1)}mb` } },
};

export default nextConfig;
