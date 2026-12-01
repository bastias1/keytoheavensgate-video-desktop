import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Send } from "./Send";
import { SignInForm } from "./SignInForm";

/** "Send to Heavensgate" opens the app with files to send; the Start menu opens it without any. */
export default function App() {
  const [files, setFiles] = useState<string[] | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Later launches add files while this window is open; the list is append-only, so re-reading it is safe.
    const load = () =>
      invoke<string[]>("files_to_send")
        .then(setFiles)
        .catch((e: unknown) => setError(String(e)));
    // Read only once listening, so a file forwarded in between isn't missed.
    const unlisten = listen("files-changed", load);
    unlisten.then(load, (e: unknown) => setError(String(e)));
    return () => void unlisten.then((stop) => stop());
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-10">
      <div className="w-full max-w-sm">
        <h1 className="mb-1 text-center text-5xl font-extralight tracking-tight">Heavensgate</h1>
        <p className="mb-8 text-center text-lg font-light text-muted-foreground">Short videos, straight into Discord.</p>
        {error && (
          <p role="alert" className="text-center text-sm text-destructive">
            {error}
          </p>
        )}
        {files && files.length > 0 && <Send files={files} />}
        {files?.length === 0 && <Account />}
      </div>
    </main>
  );
}

type SignInState = { state: "checking" } | { state: "signed-out" } | { state: "signed-in"; username: string };

/** The Start menu window: who is logged in, or the same log-in form as the website. */
function Account() {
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
    <>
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
    </>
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
