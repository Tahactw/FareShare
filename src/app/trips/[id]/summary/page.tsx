import TripSummaryPage from "./ClientPage";

// Static export (Cloudflare Pages): one placeholder shell is exported;
// public/_redirects rewrites /trips/<real-id>/summary to it and useParams()
// reads the real id from the URL client-side.
export function generateStaticParams() {
  return [{ id: "_" }];
}

export default function Page() {
  return <TripSummaryPage />;
}
