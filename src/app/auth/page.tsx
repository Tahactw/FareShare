import AuthClient from "./AuthClient";

export default async function AuthPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; redirect?: string }>;
}) {
  const { mode, redirect } = await searchParams;
  const redirectTo =
    redirect && redirect.startsWith("/") && !redirect.startsWith("//")
      ? redirect
      : null;
  return (
    <AuthClient
      initialMode={mode === "signup" ? "signup" : "signin"}
      redirectTo={redirectTo}
    />
  );
}
