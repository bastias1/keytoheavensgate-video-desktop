import { describe, expect, test } from "vitest";
import { titleAt } from "./title";

const all = (t: ReturnType<typeof titleAt>) => Array.from({ length: t.shown }, (_, i) => t.gate(i));

describe("the Account Window title", () => {
  test("types in Gate Script over the first second", () => {
    expect(titleAt(0).shown).toBe(0);
    const half = titleAt(500);
    expect(half.shown).toBe(8);
    expect(all(half)).toEqual(Array(8).fill(true));
    expect(half.done).toBe(false);
  });

  test("turns readable left to right over the next 0.8 s", () => {
    const midway = titleAt(1400);
    expect(midway.shown).toBe(16);
    expect(midway.gate(0)).toBe(false);
    expect(midway.gate(15)).toBe(true);
    expect(midway.done).toBe(false);
  });

  test("then stays readable and done, never looping like the Front Page", () => {
    for (const ms of [1800, 9000, 60_000]) {
      const t = titleAt(ms);
      expect(t.shown).toBe(16);
      expect(all(t)).toEqual(Array(16).fill(false));
      expect(t.done).toBe(true);
    }
  });
});
