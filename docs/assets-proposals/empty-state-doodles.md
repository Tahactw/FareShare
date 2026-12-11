# Empty-state doodle illustration proposals — FOR TAHA VISUAL GATE (do not ship)

**Status:** PROPOSAL ONLY. Prepared 2026-12-11. Nothing here is in the app; no asset was generated or wired into any page. Per Taha's design rule, these specs were designed with Gemini (local API, `gemini-3.1-pro`) against the live brand tokens in `src/app/globals.css` / `src/app/layout.tsx`, then checked against the real empty-state copy in code:

| Proposal | Surface | Existing copy in code |
|---|---|---|
| 1. Sonar, no trips | `/matches` | «لسه مفيش مشوار مناسب» (`src/app/matches/page.tsx`) |
| 2. My Trips empty | `/trips/mine` | «لسه مفيش رحلات عندك» (`src/app/trips/mine/page.tsx`) |
| 3. No earnings yet | `/driver/earnings` | «لسه مفيش مستحقات» (`src/app/driver/earnings/page.tsx`) |
| 4. Notifications inbox empty | header bell (`src/components/NotificationsBell.tsx`) | inbox list; caption below is proposed, not existing copy |

**Gate:** Taha picks/rejects each concept before any art is produced or code is touched. Captions marked as existing copy must not be silently replaced; sub-captions are proposals. Final art must be hand-doodle style (thick ink, flat fills), never AI-glossy/3D.

---

## Shared Style-Token Block (All 4 Empty States)

Every illustration proposed to Taha must share these exact visual tokens so the set reads as one cohesive family inside FareShare (`فير شير`):

*   **Canvas & Shell Context:** Designed for a 430px mobile PWA shell (`dir="rtl"`), centered above empty-state copy inside a `#12181A` dark screen or `#1A2326` surface card.
*   **Recommended SVG ViewBox:** `0 0 320 220` (aspect ratio ~`1.45:1`, rendered at `max-width: 260px` to `300px` on 430px screens, leaving plenty of vertical room for Egyptian Arabic headings, CTAs, and bottom nav).
*   **Safe Padding:** Keep all primary focal geometry inside an inner inset of `24px` (`x: 24..296`, `y: 20..200` in viewBox units) so wobbly strokes and outer motion marks never clip on narrow viewports.
*   **Ink & Linework:** `#171717` ink edge (`#171717`), `3.5px` to `4.5px` primary stroke width at `320x220` viewBox (`stroke-linecap="round"`, `stroke-linejoin="round"`), secondary accent/detail lines at `2px` to `2.5px`. Deliberate organic wobble (no sterile vector Bezier perfection; avoid `>4px` jitter that breaks legibility).
*   **Color & Fills:** Flat fills only — **no** soft airbrush gradients, **no** drop shadows, **no** 3D bevels, **no** glossy highlights.
    *   Dark canvas/backdrop: `#12181A` (or transparent PNG/SVG over `#12181A` / `#1A2326`).
    *   Ink outline: `#171717` (paired with a thin `1.5px` `#2F3F44` rim/halo behind dark ink elements where `#171717` sits directly on `#12181A` so the silhouette stays crisp).
    *   Brand primary: `#FF9605` to `#FFB03A` (use `#FF9605` as main orange fill and `#FFB03A` as flat secondary highlight/band — no smooth multi-stop gradients in flat vector fills).
    *   Secondary accent: `#34D399` (teal accent for active/positive signals, pins, checkmarks, or wave rings).
    *   Surface / paper / neutral fill: `#1A2326` for recessed shapes and `#F2F6F7` (off-white) for high-contrast doodle props (pages, ticket stubs, coins/notes, clock face, or eyes/highlights) when ink edges need separation from `#12181A`.
    *   Muted ink/details: `#9BAEB3` for subtle dashed paths, radar ticks, or background motion trails.
*   **Typography Pairing (UI Copy Around Art):** `Playpen Sans Arabic` for screen copy; ink-edged logo mark uses `Chewy` lettering (not inside the empty-state doodle itself unless specified).

---

## 1. Sonar Search — No Trips Yet (`/matches`)

*   **Concept (1 line):** A friendly hand-drawn radar dish and campus pin pinging quietly across a night sky with no car match picked up yet.
*   **Composition:**
    *   *Drawn:* Centered round radar dome/dish tilted slightly upward toward the right, resting on a sturdy doodle tripod base. Two concentric dashed radar arcs (`#34D399` and `#9BAEB3`) sweep outward to the right with a tiny campus location pin (`#FF9605`) sitting on the far edge out of reach.
    *   *Doodle elements:* Little `z` or `~` wave squiggles, tiny 4-point star sparkles (`#FFB03A`), a small backpack or coffee cup doodle tucked beside the tripod base, and a faint dashed road curve (`#9BAEB3`) leading toward Heliopolis campus.
    *   *Motion hint:* Radar sweep line pivots slowly back and forth (`-25deg` to `+25deg`), outer `#34D399` ping ring expands and fades, and the distant pin gently bobs.
*   **Exact Palette Usage:** Radar dish body in `#1A2326` with `#FFB03A` rim; dish screen/center dot in `#FF9605`; expanding ping ring and pin heart/dot in `#34D399`; dashed sweep arcs and road ticks in `#9BAEB3`; off-white `#F2F6F7` mini coffee cup/note highlight; `#171717` ink outlines with `#2F3F44` rim lift on dark parts.
*   **Canvas / Aspect / Size Spec (430px Shell):** ViewBox `0 0 320 220` (`~1.45:1`), rendered at `280px x 192px` (`max-width: 100%`), `24px` safe padding, primary stroke `4px` (`#171717`), secondary lines `2px`.
*   **Arabic Copy (Egyptian Dialect):**
    *   *Caption:* لسه مفيش مشوار مناسب
    *   *Sub-caption:* جرب توسع الوقت أو تغير نقطة التجمع، والرادار هيستنى معاك.
*   **Alt Text (Arabic):** رسم دودل يدوي بخطوط حبر سميكة لرادار صغير يرسل نبضات خفيفة نحو دبوس موقع دون التقاط مشوار مناسب بعد على خلفية داكنة.
*   **Image Generation Prompt (English):** Hand-drawn doodle illustration on a solid dark `#12181A` background, thick wobbly `#171717` ink outlines (`4px` weight), flat fills only, no gradients, no 3D, no glossy shading, no drop shadows. A playful tilted radar dish on a tripod base emitting soft `#34D399` teal and `#9BAEB3` dashed radar waves toward a small `#FF9605` orange location pin, with a tiny `#FFB03A` highlight band, a small `#F2F6F7` coffee cup doodle at the base, and tiny hand-drawn sparkles. Clean 2D indie app empty-state art style, generous dark margin around all edges, no text or letters.
*   **Negative Prompt:** 3D render, blender, glossy, gradient mesh, drop shadow, realistic, photographic, corporate vector, flat stock without ink outlines, thin sterile lines, text, watermark, clutter, bright white background.
*   **Taha Visual Gate Checklist:**
    *   [ ] Thick `#171717` wobbly ink outlines present on dish, tripod, and pin?
    *   [ ] Zero 3D bevels, airbrush gradients, or glossy highlights?
    *   [ ] Uses `#FF9605` / `#FFB03A` orange, `#34D399` teal, `#1A2326`, `#9BAEB3`, and `#F2F6F7` cleanly on `#12181A`?
    *   [ ] Reads clearly at `280px` width inside a `430px` mobile frame with `24px` safe margin?

---

## 2. My Trips — No Trips Yet (`/trips/mine`)

*   **Concept (1 line):** An open folded trip notebook and two empty seat-tag bookmarks waiting patiently for the student's first commute.
*   **Composition:**
    *   *Drawn:* A slightly tilted open pocket notebook/logbook (`#F2F6F7` pages with `#1A2326` cover edge and `#FF9605` spine/tab) lying flat in the center. Inside the pages are blank horizontal ruled lines (`#9BAEB3`) and a small unchecked doodle box (`#34D399`).
    *   *Doodle elements:* Two little car-seat / pass tags peeking out like bookmarks (`#FF9605` and `#FFB03A`), a doodle pencil resting diagonally across the lower corner, and tiny floating route dots (`#9BAEB3`) forming an unfinished path.
    *   *Motion hint:* Pencil gives a gentle playful wiggle/tap near the blank line, and the `#34D399` bookmark tag sways slightly.
*   **Exact Palette Usage:** Notebook pages in `#F2F6F7` with `#9BAEB3` ruled lines; notebook cover trim and bookmark tag in `#FF9605` and `#FFB03A`; unchecked status badge/accent in `#34D399`; recessed shadow/cover backing in `#1A2326`; all strokes in `#171717` (`4px` main, `2px` ruled lines).
*   **Canvas / Aspect / Size Spec (430px Shell):** ViewBox `0 0 320 220` (`~1.45:1`), rendered at `280px x 192px`, `24px` safe padding, primary stroke `4px` (`#171717`), detail lines `2px`.
*   **Arabic Copy (Egyptian Dialect):**
    *   *Caption:* لسه مفيش رحلات عندك
    *   *Sub-caption:* أول ما تحجز أو تنشئ مشوار للجامعة، هتلاقي كل تفاصيل رحلاتك هنا.
*   **Alt Text (Arabic):** رسم دودل يدوي بخطوط حبر سميكة لدفتر رحلات مفتوح بصفحات فارغة وقلم رصاص وعلامات إشارة برتقالية وخضراء على خلفية داكنة.
*   **Image Generation Prompt (English):** Hand-drawn doodle illustration on a solid dark `#12181A` background, thick wobbly `#171717` ink outlines (`4px` weight), flat fills only, no gradients, no 3D, no glossy shading, no drop shadows. An open pocket notebook with `#F2F6F7` pages, `#9BAEB3` blank ruled lines, a `#FF9605` and `#FFB03A` bookmark tab sticking out, a small `#34D399` teal square tick-box doodle, and a hand-drawn pencil resting beside it on a `#1A2326` subtle base shape. Playful 2D indie doodle style, wide safe margins, no text or words.
*   **Negative Prompt:** 3D render, glossy, smooth gradients, drop shadow, realistic notebook photo, corporate flat art, thin lines, text, letters, numbers, clutter, white background.
*   **Taha Visual Gate Checklist:**
    *   [ ] Notebook and pencil look hand-inked (`#171717`) with flat `#F2F6F7`, `#FF9605`/`#FFB03A`, and `#34D399` fills?
    *   [ ] Ruled lines stay clean and uncrowded so the empty state feels calm rather than busy?
    *   [ ] No 3D shading or drop shadows?
    *   [ ] Fits comfortably inside `24px` safe padding on `320x220` viewBox?

---

## 3. Driver Earnings — No Earnings Yet (`/driver/earnings`)

*   **Concept (1 line):** A cheerful hand-drawn piggy/jar wallet with a little sprout leaf and a single `#34D399` coin hovering above the slot.
*   **Composition:**
    *   *Drawn:* A rounded, slightly chubby doodle coin pouch / jar (`#1A2326` body with `#FF9605` top collar and `#FFB03A` side stripe) centered with a friendly hand-drawn smile and tiny eyes (`#171717` + `#F2F6F7` eye glint). Above the top slot floats a single round coin (`#34D399` face with `#FFB03A` inner ring) and a tiny sprout leaf (`#34D399`) growing off the side rim.
    *   *Doodle elements:* Small motion lines around the hovering coin, tiny plus/sparkle marks (`#FFB03A`), and a faint dotted arc showing where the coin drops in.
    *   *Motion hint:* Hovering `#34D399` coin bobs gently up and down (`4px` travel) while the jar gives a subtle celebratory tilt when hovered/tapped.
*   **Exact Palette Usage:** Coin pouch body in `#1A2326` with `#2F3F44` subtle contour and `#F2F6F7` eye highlights; pouch collar and accent band in `#FF9605` and `#FFB03A`; hovering coin and sprout leaf in `#34D399`; dotted drop guide in `#9BAEB3`; primary ink strokes `#171717` (`4px`).
*   **Canvas / Aspect / Size Spec (430px Shell):** ViewBox `0 0 320 220` (`~1.45:1`), rendered at `280px x 192px`, `24px` safe padding, primary stroke `4px` (`#171717`), secondary lines `2px`.
*   **Arabic Copy (Egyptian Dialect):**
    *   *Caption:* لسه مفيش مستحقات
    *   *Sub-caption:* كمل أول مشوار كسائق، وهتظهر هنا مستحقاتك وتفاصيل الحساب أول بأول.
*   **Alt Text (Arabic):** رسم دودل يدوي بخطوط حبر سميكة لحصالة نقود لطيفة ذات ملامح بسيطة وعملة خضراء تطفو فوق فتحتها مع ورقة نبات صغيرة على خلفية داكنة.
*   **Image Generation Prompt (English):** Hand-drawn doodle illustration on a solid dark `#12181A` background, thick wobbly `#171717` ink outlines (`4px` weight), flat fills only, no gradients, no 3D, no glossy shading, no drop shadows. A friendly rounded coin jar in `#1A2326` with a `#FF9605` orange collar, `#FFB03A` stripe, simple cute doodle eyes with `#F2F6F7` glints, a small `#34D399` teal leaf sprout on the side, and a single `#34D399` teal coin floating above the slot with `#9BAEB3` dashed motion lines. Playful 2D indie doodle style, wide safe margins, no text or currency symbols.
*   **Negative Prompt:** 3D render, metallic sheen, gold gradient, glossy highlights, drop shadow, realistic coins, corporate vector, thin lines, text, dollar signs, clutter, white background.
*   **Taha Visual Gate Checklist:**
    *   [ ] Cute expression reads as playful indie doodle (Taha style), not generic stock or 3D?
    *   [ ] Flat fills only — no metallic sheen or gradient coins?
    *   [ ] Exact brand hexes (`#12181A`, `#1A2326`, `#FF9605`, `#FFB03A`, `#34D399`, `#F2F6F7`, `#9BAEB3`) respected?
    *   [ ] Safe padding (`24px`) preserved around the floating coin and sprout?

---

## 4. Notifications — Empty Inbox (Header Bell)

*   **Concept (1 line):** A cozy hand-drawn bell with a little sleepy `z` cloud and a quiet `#34D399` dot sitting beside it, signaling all caught up.
*   **Composition:**
    *   *Drawn:* A plump, slightly tilted hand-drawn bell (`#FF9605` body, `#FFB03A` highlight band, `#1A2326` clapper/interior) suspended from a small top loop. Beside the bell sits a tiny puffy doodle cloud/bubble (`#F2F6F7` fill, `#171717` ink outline) with a small `#34D399` dot and quiet `~` / `z` doodle marks (`#9BAEB3`).
    *   *Doodle elements:* A tiny calm wave under the clapper (muted, not ringing), two small four-point stars (`#FFB03A`), and a soft `#9BAEB3` dashed halo.
    *   *Motion hint:* Bell rocks very gently (`-4deg` to `+4deg`) with clapper lag; tiny `#34D399` dot pulses softly.
*   **Exact Palette Usage:** Bell body in `#FF9605` with `#FFB03A` flat highlight stripe and `#1A2326` inner clapper recess; quiet bubble/cloud in `#F2F6F7`; calm status dot in `#34D399`; quiet wave/tick marks in `#9BAEB3`; primary ink strokes `#171717` (`4px`).
*   **Canvas / Aspect / Size Spec (430px Shell):** ViewBox `0 0 320 220` (`~1.45:1`), rendered at `260px x 180px` (compact enough for a popover or empty inbox panel on a `430px` screen), `24px` safe padding, primary stroke `4px` (`#171717`), secondary lines `2px`.
*   **Arabic Copy (Egyptian Dialect):**
    *   *Caption:* مفيش إشعارات جديدة دلوقتي
    *   *Sub-caption:* هنبعتلك أول ما حد يبعت طلب، يأكد حجز، أو يتغير حال مشوارك.
*   **Alt Text (Arabic):** رسم دودل يدوي بخطوط حبر سميكة لجرس إشعارات برتقالي هادئ بجانبه فقاعة صغيرة ونقطة خضراء دلالة على هدوء صندوق التنبيهات على خلفية داكنة.
*   **Image Generation Prompt (English):** Hand-drawn doodle illustration on a solid dark `#12181A` background, thick wobbly `#171717` ink outlines (`4px` weight), flat fills only, no gradients, no 3D, no glossy shading, no drop shadows. A playful slightly tilted `#FF9605` orange bell with a `#FFB03A` highlight band and `#1A2326` inner clapper, next to a small `#F2F6F7` speech/sleep puff doodle, a tiny `#34D399` teal dot, and `#9BAEB3` calm motion lines. Playful 2D indie doodle style, wide safe margins, no text or letters.
*   **Negative Prompt:** 3D render, glossy, gradients, drop shadow, realistic metal, corporate icon pack, thin lines, text, numbers, red alert badge, clutter, white background.
*   **Taha Visual Gate Checklist:**
    *   [ ] Bell feels calm and friendly ("all caught up"), avoiding harsh red warning colors?
    *   [ ] Thick `#171717` wobbly ink strokes and flat fills match the other three empty states?
    *   [ ] Clean silhouette inside a compact empty-inbox/popover slot on a `430px` screen?
    *   [ ] Safe padding (`24px`) intact?

---
