import { invoke } from "@tauri-apps/api/core";
import { expect, test, vi } from "vitest";
import { openYourVideos, SignInAgain } from "@/lib/desktop";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));

test("an ended session rejects with SignInAgain", async () => {
  vi.mocked(invoke).mockRejectedValueOnce("Sign in again.");
  await expect(openYourVideos()).rejects.toBeInstanceOf(SignInAgain);
});

test("any other refusal rejects with an Error carrying the command's message", async () => {
  vi.mocked(invoke).mockRejectedValueOnce("Couldn't open your browser.");
  const refusal = openYourVideos().catch((e: unknown) => e);
  expect(await refusal).toEqual(new Error("Couldn't open your browser."));
  expect(await refusal).not.toBeInstanceOf(SignInAgain);
});
