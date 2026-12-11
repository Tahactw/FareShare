export function safeInternalPath(
  value: string | null | undefined,
): string | null {
  if (!value || !value.startsWith("/")) {
    return null;
  }

  if (value[1] === "/" || value[1] === "\\") {
    return null;
  }

  // WHATWG URL parsing treats backslashes as slashes and strips tabs/newlines,
  // so either can turn an apparently internal path into an off-origin URL.
  if (value.includes("\\")) {
    return null;
  }

  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return null;
    }
  }

  try {
    const url = new URL(value, "https://fare-share.me");
    if (url.origin !== "https://fare-share.me") {
      return null;
    }

    // Dot-segment normalization can still produce a protocol-relative
    // result ("/..//evil.com" -> "//evil.com"), which the router would
    // resolve off-origin on the next hop. Reject it here.
    if (url.pathname.startsWith("//")) {
      return null;
    }

    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}
