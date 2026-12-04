import { useEffect, useState } from "react";
import { titleAt, WORD } from "@/lib/title";

/**
 * The Account Window's heading: the Heavensgate logo, then "keytoheavensgate" typed in Gate Script and turning readable,
 * once each time the window opens. Under reduced motion it is the readable word, still.
 */
export function Title() {
  // null: the readable word, still. That is the first paint, and all that reduced motion ever shows.
  const [ms, setMs] = useState<number | null>(null);

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = performance.now();
    const id = setInterval(() => {
      const now = performance.now() - start;
      setMs(now);
      if (titleAt(now).done) clearInterval(id);
    }, 40);
    return () => clearInterval(id);
  }, []);

  const { shown, gate, done } = titleAt(ms ?? Infinity);
  return (
    <div className="mb-8 flex flex-col items-center gap-4">
      {/* The logo as a mask, so it takes the text colour. */}
      <span aria-hidden className="size-16 bg-current [mask:url(/icon.svg)_center/contain_no-repeat]" />
      <h1 aria-label={WORD} className="grid text-4xl font-extralight tracking-tight">
        {/* The readable word, invisible, holds the width, so the letters type in from a fixed left edge. */}
        <span aria-hidden className="invisible col-start-1 row-start-1">
          {WORD}
        </span>
        <span aria-hidden className="col-start-1 row-start-1 flex items-center">
          {[...WORD.slice(0, shown)].map((c, i) => (
            <span key={i} className={gate(i) ? "font-gate" : undefined}>
              {c}
            </span>
          ))}
          {!done && <span className="ml-0.5 h-8 w-px bg-current [animation:caret_1s_steps(1)_infinite]" />}
        </span>
      </h1>
    </div>
  );
}
