export const WORD = "keytoheavensgate";
// The Front Page title's timing (keytoheavensgate-front-page/src/components/title.tsx), played once and kept readable.
const TYPE = 1000, REVEAL = 800;
const FLICKER = 120; // each letter flickers between the two scripts this long before it settles

/** What the title shows `ms` after it starts: how many letters, which of them are still Gate Script, and whether it has finished. */
export function titleAt(ms: number) {
  const n = WORD.length;
  if (ms < TYPE) return { shown: Math.ceil((ms / TYPE) * n), gate: (_i: number) => true, done: false };
  if (ms >= TYPE + REVEAL) return { shown: n, gate: (_i: number) => false, done: true };
  const r = ms - TYPE;
  return {
    shown: n,
    gate: (i: number) => {
      const since = r - (i / n) * (REVEAL - FLICKER);
      return since < 0 || (since < FLICKER && Math.floor(since / 40) % 2 === 0);
    },
    done: false,
  };
}
