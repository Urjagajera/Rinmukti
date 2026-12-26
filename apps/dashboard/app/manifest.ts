import type { MetadataRoute } from "next";

/** M66: lets a phone or computer put Rinmukti on the home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/", name: "Rinmukti", short_name: "Rinmukti", description: "Who will pay late, who to call today and what has come in.",
    start_url: "/", scope: "/", display: "standalone", background_color: "#f5f7f9", theme_color: "#00796b",
    icons: [
      { src: "/icons/192.png", sizes: "192x192", type: "image/png" }, { src: "/icons/512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
