/**
 * Active-tab matching for BottomNav / HeaderNav / avatar menu.
 *
 * next.config.ts sets `trailingSlash: true`, so usePathname() returns
 * "/home/" (with the slash) on the home page. The old inline check
 * `pathname === href || (href !== "/home" && pathname.startsWith(href + "/"))`
 * therefore NEVER marked الرئيسية active: the exact match failed on the
 * trailing slash and /home was the one href excluded from the prefix
 * branch (رحلاتي/حسابي only worked through that branch). Taha caught it
 * 2026-12-21: «لما بكون هنا في الهوم مفيش اندكيتور ليه؟».
 *
 * Normalize trailing slashes on both sides, then exact-match, with
 * sub-routes keeping their section lit — except /home, whose sub-paths
 * are not the home tab itself.
 */
export function isNavActive(
  pathname: string | null | undefined,
  href: string,
): boolean {
  if (!pathname || href.includes("?")) return false;
  const normalize = (path: string) =>
    path.length > 1 ? path.replace(/\/+$/, "") : path;
  const current = normalize(pathname);
  const target = normalize(href);
  return (
    current === target ||
    (target !== "/home" && current.startsWith(`${target}/`))
  );
}
