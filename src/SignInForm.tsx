import { invoke } from "@tauri-apps/api/core";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** The same log-in form as the website. */
export function SignInForm({ initialError, onSignedIn }: { initialError: string | null; onSignedIn: (username: string) => void }) {
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState(initialError);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    try {
      onSignedIn(
        await invoke<string>("sign_in", {
          username: String(form.get("username") ?? ""),
          password: String(form.get("password") ?? ""),
          remember,
        }),
      );
    } catch (e) {
      setError(String(e));
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="glass flex flex-col gap-4 rounded-3xl p-6">
      <div className="flex flex-col gap-2">
        <Label htmlFor="username">Username</Label>
        <Input id="username" name="username" autoComplete="username" required autoFocus />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>
      <Label className="font-normal">
        <Checkbox checked={remember} onCheckedChange={setRemember} />
        Remember me
      </Label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="mt-2">
        {pending ? "Logging in…" : "Log in"}
      </Button>
    </form>
  );
}
