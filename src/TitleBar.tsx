import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/** In place of the Windows title bar: drag the window by it; – minimises, × closes (and stops the queue). */
export function TitleBar({ wordmark = false }: { wordmark?: boolean }) {
  return (
    <header data-tauri-drag-region="deep" className="flex h-10 shrink-0 items-center gap-1 pr-1 pl-4 select-none">
      {wordmark && <span className="text-sm font-light tracking-tight">keytoheavensgate</span>}
      <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Minimise" onClick={() => void getCurrentWindow().minimize()}>
        <Minus />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="hover:bg-destructive hover:text-primary-foreground"
        aria-label="Close"
        onClick={() => void getCurrentWindow().close()}
      >
        <X />
      </Button>
    </header>
  );
}

/** The title bar's height in logical px (`h-10`), for sizing the Send Window to its content. */
export const TITLE_BAR_HEIGHT = 40;
