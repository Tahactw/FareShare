// Static export serves the "_" placeholder shell for /trips/<id>/* via
// Cloudflare _redirects rewrites. useParams() normally reads the real id
// from the URL; if it ever returns the placeholder, parse the pathname.
export function resolveTripId(param: string | string[] | undefined): string {
  const fromParam = Array.isArray(param) ? (param[0] ?? "") : (param ?? "");
  if (fromParam && fromParam !== "_") return fromParam;
  if (typeof window !== "undefined") {
    const match = window.location.pathname.match(/^\/trips\/([^/]+)\//);
    if (match && match[1] !== "_") return decodeURIComponent(match[1]);
  }
  return fromParam;
}
