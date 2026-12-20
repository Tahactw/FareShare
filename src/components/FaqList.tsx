"use client";

import { useId, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown } from "lucide-react";

type Faq = { q: string; a: string };

/** FAQ accordion with smooth spring height animation (first item open). */
export default function FaqList({ faqs }: { faqs: readonly Faq[] }) {
  const [open, setOpen] = useState(0);
  // Unique per instance: index-only ids would collide (and break
  // aria-controls/aria-labelledby) if the list is ever rendered twice.
  const uid = useId().replace(/:/g, "");

  return (
    <div className="mt-4 space-y-2">
      {faqs.map((faq, i) => {
        const isOpen = open === i;
        return (
          <div key={faq.q} className="fs-a-card overflow-hidden">
            {/* WAI APG accordion pattern: the toggle button sits inside
                a heading so each question joins the page outline under
                the FAQ section h2. */}
            <h3>
            <button
              type="button"
              onClick={() => setOpen(isOpen ? -1 : i)}
              aria-expanded={isOpen}
              aria-controls={`faq-panel-${uid}-${i}`}
              id={`faq-button-${uid}-${i}`}
              className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-3.5 text-start text-[15px] font-bold text-[var(--fs-text)]"
            >
              <span>{faq.q}</span>
              <motion.span
                animate={{ rotate: isOpen ? 180 : 0 }}
                transition={{ type: "spring", stiffness: 300, damping: 24 }}
                aria-hidden="true"
                className={`shrink-0 ${isOpen ? "text-[var(--fs-brand-text)]" : "text-[var(--fs-text-subtle)]"}`}
              >
                <ChevronDown className="h-5 w-5" strokeWidth={2} />
              </motion.span>
            </button>
            </h3>
            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.div
                  key="content"
                  id={`faq-panel-${uid}-${i}`}
                  role="region"
                  aria-labelledby={`faq-button-${uid}-${i}`}
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ type: "spring", stiffness: 260, damping: 30 }}
                >
                  <p className="fs-a-body px-4 pb-4">
                    {faq.a}
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
}
