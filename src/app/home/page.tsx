"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import HomeClient from "./HomeClient";

function HomePageInner() {
  const searchParams = useSearchParams();
  return <HomeClient browse={searchParams.get("browse") === "1"} />;
}

export default function HomePage() {
  return (
    <Suspense fallback={null}>
      <HomePageInner />
    </Suspense>
  );
}
