import path from "node:path";
import type { NextConfig } from "next";
import { maxUploadMb } from "./lib/limits";

// Amplify packages the server separately from the build environment. Only inline
// public origins, never the full environment or any database/provider credentials.
function dashboardOrigins() {
  if (process.env.RINMUKTI_AMPLIFY_BUILD !== "1") return {};
  function origin(key: string, value: string | undefined) {
    const url = URL.parse(value || "");
    if (!url || url.protocol !== "https:" || (value !== url.origin && value !== url.origin + "/")) {
      throw new Error(key + " must be the public HTTPS API origin without credentials or a path");
    }
    return url.origin;
  }
  const api = origin("RINMUKTI_API_URL", process.env.RINMUKTI_API_URL);
  return {
    RINMUKTI_API_URL: api,
    RINMUKTI_PUBLIC_URL: origin("RINMUKTI_PUBLIC_URL", process.env.RINMUKTI_PUBLIC_URL || api),
  };
}

const nextConfig: NextConfig = {
  env: dashboardOrigins(),
  // For deploy/dashboard.Dockerfile: a small server with only the files it uses. The root holds the shared code.
  ...(process.env.RINMUKTI_STANDALONE === "1" && { output: "standalone", outputFileTracingRoot: path.join(process.cwd(), "../..") }),
  // The dashboard talks only to the Rinmukti API (one process owns the database).
  poweredByHeader: false,
  // A visitor who is not signed in meets the introduction. Every other owner page still sends them to /login.
  redirects: async () => [{ source: "/", missing: [{ type: "cookie", key: "rmk_owner" }], destination: "/welcome", permanent: false }],
  // No floating development badge (keeps screenshots and demos clean).
  devIndicators: false,
  // Invoice uploads go through a server action: allow the configured file size plus form overhead.
  experimental: { serverActions: { bodySizeLimit: `${Math.ceil(maxUploadMb() + 1)}mb` } },
};

export default nextConfig;
