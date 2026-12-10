import MainButton from "@/components/MainButton";

// Taha's final logo (2026-12-10, «logo last version»): the dark tactile
// push-button badge is THE logo — header, loading, splash, and the centre
// nav button all use the one design (MainButton). The transparent
// ink-outline version he sent minutes earlier is superseded.
export default function Logo({ className = "" }: { className?: string }) {
  return <MainButton className={className} />;
}
