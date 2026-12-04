import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import * as desktop from "@/lib/desktop";
import { Send } from "./Send";
import { SignInForm } from "./SignInForm";
import { Title } from "./Title";
import { TitleBar } from "./TitleBar";

/** "Send to Heavensgate" opens the app with files to send; the Start menu opens it without any. */
export default function App() {
  const [files, setFiles] = useState<string[] | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState("");

  // The label is optional: without a version it just doesn't show, so a failure isn't an error to surface.
  useEffect(() => void getVersion().then(setVersion, () => {}), []);

  useEffect(() => {
    // Later launches add files while this window is open; the list is append-only, so re-reading it is safe.
    const load = () =>
      desktop
        .filesToSend()
        .then(setFiles)
        .catch((e: Error) => setError(e.message));
    // Read only once listening, so a file forwarded in between isn't missed.
    const unlisten = listen("files-changed", load);
    unlisten.then(load, (e: unknown) => setError(String(e)));
    return () => void unlisten.then((stop) => stop());
  }, []);

  const sending = files !== undefined && files.length > 0;
  // The window starts hidden so it never flashes before it's in place; the Send Window shows itself once placed.
  useEffect(() => {
    if (!sending && (files || error)) void getCurrentWindow().show();
  }, [sending, files, error]);

  if (sending) return <Send files={files} error={error} />;
  return (
    <div className="relative flex h-screen flex-col">
      <TitleBar />
      <main className="flex flex-1 items-center justify-center px-6 pb-10">
        <div className="w-full max-w-sm">
          <Title />
          {error && (
            <p role="alert" className="text-center text-sm text-destructive">
              {error}
            </p>
          )}
          {files?.length === 0 && <Account />}
        </div>
      </main>
      {version && <p className="absolute bottom-2 w-full text-center text-xs text-muted-foreground">v{version}</p>}
    </div>
  );
}

type SignInState = { state: "checking" } | { state: "signed-out" } | { state: "signed-in"; username: string };

/** The Start menu window: who is logged in, or the same log-in form as the website. */
function Account() {
  const [signIn, setSignIn] = useState<SignInState>({ state: "checking" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    desktop
      .currentUser()
      .then((username) => setSignIn(username ? { state: "signed-in", username } : { state: "signed-out" }))
      .catch((e: Error) => {
        setError(e.message);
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
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="glass flex flex-col gap-4 rounded-3xl p-6 text-center">
      <p>
        Logged in as <span className="font-medium">{username}</span>
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button
        disabled={opening}
        onClick={async () => {
          setOpening(true);
          setError(null);
          try {
            await desktop.openYourVideos();
          } catch (e) {
            if (e instanceof desktop.SignInAgain) return onSignedOut();
            setError((e as Error).message);
          } finally {
            setOpening(false);
          }
        }}
      >
        {opening ? "Opening…" : "Your Videos"}
      </Button>
      <Button
        variant="outline"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          await desktop.signOut();
          onSignedOut();
        }}
      >
        {pending ? "Logging out…" : "Log out"}
      </Button>
    </div>
  );
}
