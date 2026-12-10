import { afterEach, describe, expect, it, vi } from "vitest";
import { installKeyboardShortcuts } from "./keyboard";

class Control {
  tagName = "INPUT";
  isContentEditable = false;
}
afterEach(() => vi.unstubAllGlobals());

describe("keyboard shortcut interception", () => {
  it.each([false, true])("intercepts scrolling keys only while a managed session is active: %s", (active) => {
    let listener!: (event: KeyboardEvent) => void;
    vi.stubGlobal("HTMLElement", Control);
    vi.stubGlobal("window", { addEventListener: (_name: string, callback: typeof listener) => { listener = callback; }, removeEventListener: vi.fn() });
    const onNext = vi.fn();
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const cleanup = installKeyboardShortcuts({ isActive: () => active, onNext, onPrevious: vi.fn(), onBookmark: vi.fn(), onNotInterested: vi.fn(), onOpenPost: vi.fn() });
    listener({ key: "ArrowDown", composedPath: () => [], preventDefault, stopPropagation } as unknown as KeyboardEvent);
    expect(onNext).toHaveBeenCalledTimes(active ? 1 : 0);
    expect(preventDefault).toHaveBeenCalledTimes(active ? 1 : 0);
    // X handles the same keys itself, so a handled key must not reach the page.
    expect(stopPropagation).toHaveBeenCalledTimes(active ? 1 : 0);
    cleanup();
  });

  it("uses the composed origin to leave shadow-root inputs editable", () => {
    let listener!: (event: KeyboardEvent) => void;
    vi.stubGlobal("HTMLElement", Control);
    vi.stubGlobal("window", { addEventListener: (_name: string, callback: typeof listener) => { listener = callback; }, removeEventListener: vi.fn() });
    const onNext = vi.fn();
    const preventDefault = vi.fn();
    const cleanup = installKeyboardShortcuts({ onNext, onPrevious: vi.fn(), onBookmark: vi.fn(), onNotInterested: vi.fn(), onOpenPost: vi.fn() });
    listener({ key: "ArrowDown", target: {}, composedPath: () => [new Control()], preventDefault } as unknown as KeyboardEvent);
    expect(onNext).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
    cleanup();
  });

  it.each(["menu", "dialog"])("leaves its keys to an open X %s", (role) => {
    let listener!: (event: KeyboardEvent) => void;
    vi.stubGlobal("HTMLElement", Control);
    vi.stubGlobal("window", { addEventListener: (_name: string, callback: typeof listener) => { listener = callback; }, removeEventListener: vi.fn() });
    const onNext = vi.fn();
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const cleanup = installKeyboardShortcuts({ onNext, onPrevious: vi.fn(), onBookmark: vi.fn(), onNotInterested: vi.fn(), onOpenPost: vi.fn() });
    const inside = Object.assign(new Control(), {
      tagName: "DIV",
      closest: (selector: string) => selector.split(",").some((part) => part.trim() === `[role='${role}']`) ? {} : null
    });
    listener({ key: "ArrowDown", composedPath: () => [inside], preventDefault, stopPropagation } as unknown as KeyboardEvent);
    expect(onNext).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
    expect(stopPropagation).not.toHaveBeenCalled();
    cleanup();
  });

  it("leaves keys it does not handle to the page", () => {
    let listener!: (event: KeyboardEvent) => void;
    vi.stubGlobal("HTMLElement", Control);
    vi.stubGlobal("window", { addEventListener: (_name: string, callback: typeof listener) => { listener = callback; }, removeEventListener: vi.fn() });
    const handlers = { onNext: vi.fn(), onPrevious: vi.fn(), onBookmark: vi.fn(), onNotInterested: vi.fn(), onOpenPost: vi.fn() };
    const stopPropagation = vi.fn();
    const cleanup = installKeyboardShortcuts(handlers);
    listener({ key: "l", composedPath: () => [], preventDefault: vi.fn(), stopPropagation } as unknown as KeyboardEvent);
    expect(stopPropagation).not.toHaveBeenCalled();
    for (const handler of Object.values(handlers)) expect(handler).not.toHaveBeenCalled();
    cleanup();
  });
});
