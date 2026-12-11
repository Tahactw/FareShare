import type { MetadataRoute } from "next";

// Static export: generated as /sitemap.xml at build time. Only the
// public, indexable pages belong here (see robots.ts).
export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = "https://fare-share.me";
  return [
    { url: `${base}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/auth/`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${base}/safety/`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${base}/terms/`, changeFrequency: "yearly", priority: 0.4 },
    { url: `${base}/privacy/`, changeFrequency: "yearly", priority: 0.4 },
  ];
}
