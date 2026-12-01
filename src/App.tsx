import { invoke } from "@tauri-apps/api/core";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type SignInState = { state: "checking" } | { state: "signed-out" } | { state: "signed-in"; username: string };

/** The window the Start menu opens: who is logged in, or the same log-in form as the website. */
export default function App() {
  const [signIn, setSignIn] = useState<SignInState>({ state: "checking" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<string | null>("current_user")
      .then((username) => setSignIn(username ? { state: "signed-in", username } : { state: "signed-out" }))
      .catch((e: unknown) => {
        // Commands reject with their message string; a broken bridge rejects with an Error.
        setError(e instanceof Error ? e.message : String(e));
        setSignIn({ state: "signed-out" });
      });
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-10">
      <div className="w-full max-w-sm">
        <h1 className="mb-1 text-center text-5xl font-extralight tracking-tight">Heavensgate</h1>
        <p className="mb-8 text-center text-lg font-light text-muted-foreground">Short videos, straight into Discord.</p>
        {signIn.state === "checking" && <p className="text-center text-muted-foreground">Checking who is logged in…</p>}
        {signIn.state === "signed-out" && (
          <SignInForm
            initialError={error}
            onSignedIn={(username) => {
              setError(null);
              setSignIn({ state: "signed-in", username });
            }}
          />
        )}
        {signIn.state === "signed-in" && (
          <SignedIn username={signIn.username} onSignedOut={() => setSignIn({ state: "signed-out" })} />
        )}
      </div>
    </main>
  );
}

function SignInForm({ initialError, onSignedIn }: { initialError: string | null; onSignedIn: (username: string) => void }) {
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

function SignedIn({ username, onSignedOut }: { username: string; onSignedOut: () => void }) {
  const [pending, setPending] = useState(false);
  return (
    <div className="glass flex flex-col gap-4 rounded-3xl p-6 text-center">
      <p>
        Logged in as <span className="font-medium">{username}</span>
      </p>
      <Button
        variant="outline"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          await invoke("sign_out");
          onSignedOut();
        }}
      >
        {pending ? "Logging out…" : "Log out"}
      </Button>
    </div>
  );
}
