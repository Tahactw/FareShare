import MainButton from "@/components/MainButton";

// Taha's logo (2026-12-10, ink-edged redesign): the flat hand-drawn ink
// ring with Chewy lettering is THE logo — header, loading, splash, and
// the centre nav button all use the one design (MainButton). The dark
// tactile push-button badge is superseded.
export default function Logo({ className = "" }: { className?: string }) {
  return <MainButton className={className} />;
}
