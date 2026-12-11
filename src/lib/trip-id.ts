// Static export serves the "_" placeholder shell for /trips/<id>/* via
// Cloudflare _redirects rewrites. useParams() normally reads the real id
// from the URL; if it ever returns the placeholder, parse the pathname.
export function resolveTripId(param: string | string[] | undefined): string {
  const fromParam = Array.isArray(param) ? (param[0] ?? "") : (param ?? "");
  if (fromParam && fromParam !== "_") return fromParam;
  if (typeof window !== "undefined") {
    const match = window.location.pathname.match(/^\/trips\/([^/]+)\//);
    if (match && match[1] !== "_") {
      // A malformed %-escape (e.g. /trips/%zz/lobby) makes decodeURIComponent
      // throw URIError during render → the error boundary. Fall back to the
      // raw segment: the .eq('id', ...) on the UUID PK then 22P02s and the
      // pages show their honest not-found copy.
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return match[1];
      }
    }
  }
  return fromParam;
}
