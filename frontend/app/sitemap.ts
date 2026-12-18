import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = "https://hellostranger.chat";
  return ["", "/privacy", "/terms", "/guidelines"].map(path => ({
    url: `${base}${path}`,
    lastModified: new Date(),
  }));
}
