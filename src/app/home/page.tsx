"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import HomeClient from "./HomeClient";
import HomeLoading from "./loading";

function HomePageInner() {
  const searchParams = useSearchParams();
  return <HomeClient browse={searchParams.get("browse") === "1"} />;
}

export default function HomePage() {
  return (
    // Route-matched skeleton (#1128): a null fallback flashed a blank
    // screen instead of the /home skeleton while useSearchParams
    // resolved, so reuse the loading.tsx component for this boundary.
    <Suspense fallback={<HomeLoading />}>
      <HomePageInner />
    </Suspense>
  );
}
