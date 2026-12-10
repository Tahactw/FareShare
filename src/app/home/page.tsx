import HomeClient from "./HomeClient";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ browse?: string }>;
}) {
  const { browse } = await searchParams;
  return <HomeClient browse={browse === "1"} />;
}
