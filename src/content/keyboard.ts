import { KEY_BINDINGS } from "@/shared/constants";

export interface KeyboardHandlers {
  isActive?: () => boolean;
  onNext: () => void;
  onPrevious: () => void;
  onBookmark: () => void;
  onNotInterested: () => void;
  onOpenPost: () => void;
}

const SHORTCUTS: [readonly string[], Exclude<keyof KeyboardHandlers, "isActive">][] = [
  [KEY_BINDINGS.next, "onNext"],
  [KEY_BINDINGS.previous, "onPrevious"],
  [KEY_BINDINGS.bookmark, "onBookmark"],
  [KEY_BINDINGS.notInterested, "onNotInterested"],
  [KEY_BINDINGS.openPost, "onOpenPost"]
];

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tagName = target.tagName.toLowerCase();
  return target.isContentEditable || tagName === "input" || tagName === "textarea" || tagName === "select";
}

export function installKeyboardShortcuts(handlers: KeyboardHandlers): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (handlers.isActive?.() === false) {
      return;
    }
    // Events from the overlay's shadow root are retargeted to its host, so read the real origin.
    const origin = event.composedPath()[0] ?? event.target;
    if (isEditable(origin) || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }

    const shortcut = SHORTCUTS.find(([keys]) => keys.includes(event.key));
    if (!shortcut) {
      return;
    }

    event.preventDefault();
    // X binds these keys to its own shortcuts, which would scroll the feed out from under the session.
    event.stopPropagation();
    handlers[shortcut[1]]();
  };

  window.addEventListener("keydown", onKeyDown, { capture: true });

  return () => {
    window.removeEventListener("keydown", onKeyDown, { capture: true });
  };
}
