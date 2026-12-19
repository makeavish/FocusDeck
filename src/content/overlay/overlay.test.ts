// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OVERLAY_HOST_ID } from "@/shared/constants";
import type { DeckViewState } from "@/core/deck-engine";
import { OverlayController, type OverlayCallbacks } from "./overlay";

let overlay: OverlayController;
let shadow: ShadowRoot;
let callbacks: OverlayCallbacks;
const find = <T extends HTMLElement = HTMLButtonElement>(selector: string) => shadow.querySelector<T>(selector)!;
const mainButton = () => find(".question .primary");
const custom = () => find<HTMLInputElement>(".choices input");

function type(text: string) {
  const input = custom();
  input.value = text;
  input.dispatchEvent(new Event("input"));
}

function view(): DeckViewState {
  const focusedHandle = { id: "a", element: document.createElement("article") };
  return {
    focusedHandle, focusedMeta: null, feedCount: 1, feedItems: [focusedHandle],
    navigation: { canPrevious: false, canNext: true },
    snapshot: {
      adapterId: "x", phase: "active", startedAt: 0, updatedAt: 0, focusedPostId: "a", pauseReason: null,
      config: { themeMode: "system", minimalMode: true, postLimit: 10 },
      stats: { viewedCount: 1, viewedPostIds: ["a"], actions: { bookmarked: 0, openedDetails: 0, notInterested: 0 } }
    }
  };
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  callbacks = {
    onStartSession: vi.fn(), onPrevious: vi.fn(), onNext: vi.fn(), onAction: vi.fn(),
    onOpenPost: vi.fn(), onOpenSettings: vi.fn(), onEnd: vi.fn(), onCloseTab: vi.fn(),
    onResume: vi.fn(), onDiscard: vi.fn(), isBookmarked: vi.fn(() => false)
  };
  overlay = new OverlayController(callbacks);
  overlay.mount();
  overlay.setPromptPostLimitCap(100);
  overlay.setPromptVisible(true);
  shadow = document.getElementById(OVERLAY_HOST_ID)!.shadowRoot!;
});
afterEach(() => {
  overlay.unmount();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("choosing a session", () => {
  it("does not move focus away from Chat, even at the daily limit", () => {
    const chat = document.createElement("button");
    document.body.append(chat);
    chat.focus();
    expect(document.activeElement).toBe(chat);
    expect(mainButton().textContent).toBe("Read 10 posts");
    overlay.setDailyLimitContext({ postsToday: 100 });
    overlay.setDailyLimitReached(true);
    expect(mainButton().textContent).toBe("Close tab");
    expect(document.activeElement).toBe(chat);
    expect(shadow.querySelector("[aria-modal=true]")).toBeNull();
    mainButton().click();
    expect(callbacks.onCloseTab).toHaveBeenCalledOnce();
  });

  it("retains an empty custom draft and reads 3 after typing 3", () => {
    find(".custom").click();
    type("");
    expect(custom().value).toBe("");
    expect(mainButton().disabled).toBe(true);
    expect(find("#count-note").textContent).toBe("Enter a number of posts.");
    type("3");
    expect(mainButton().textContent).toBe("Read 3 posts");
    custom().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(callbacks.onStartSession).toHaveBeenCalledWith({ postLimit: 3 });
  });

  it.each(["0", "-1", "1.2", "1e2", " ", "101", "9007199254740992"])("does not submit an invalid count of %s", draft => {
    find(".custom").click();
    type(draft);
    expect(custom().value).toBe(draft);
    mainButton().click();
    expect(callbacks.onStartSession).not.toHaveBeenCalled();
    expect(custom().getAttribute("aria-invalid")).toBe("true");
  });

  it("keeps the focused draft while another tab uses the allowance and offers the last post directly", () => {
    find(".custom").click();
    type("7");
    overlay.setPromptPostLimitCap(3);
    expect(shadow.activeElement).toBe(custom());
    expect(custom().value).toBe("7");
    expect(mainButton().disabled).toBe(true);
    expect([...shadow.querySelectorAll(".choices button:not(.custom)")].map(p => p.textContent)).toEqual(["1", "2", "3"]);
    overlay.setPromptPostLimitCap(1);
    expect(find(".choices").hidden).toBe(true);
    expect(mainButton().textContent).toBe("Read 1 post");
  });

  it("retains the draft through a loading error and only retries by request", () => {
    find(".custom").click();
    type("17");
    overlay.setWaiting(true);
    expect(mainButton().disabled).toBe(true);
    overlay.setWaiting(false, "X hasn’t loaded any posts.");
    expect(mainButton().textContent).toBe("Retry");
    mainButton().click();
    expect(callbacks.onStartSession).toHaveBeenCalledWith({ postLimit: 17 });
  });
});

describe("reading", () => {
  it("opens a post and sends feedback directly from the bar without a dialog", () => {
    const current = view();
    overlay.setView(current);
    const open = find('.rail > [aria-keyshortcuts="o"]');
    const feedback = find('.rail > [aria-keyshortcuts="x"]');
    expect(open.textContent).toBe("Open");
    expect(feedback.textContent).toBe("Not interested");
    open.click();
    expect(callbacks.onOpenPost).toHaveBeenCalledOnce();

    feedback.click();
    expect(shadow.querySelector("dialog")).toBeNull();
    expect(callbacks.onAction).toHaveBeenCalledExactlyOnceWith("notInterested", current.focusedHandle);

    overlay.setView({ ...current, focusedHandle: null }, "early");
    expect(feedback.disabled).toBe(true);
    expect(open.disabled).toBe(true);
    find('[aria-label="More actions"]').click();
    expect(find('[aria-keyshortcuts="s"]').disabled).toBe(true);
  });

  it("keeps one progress count when revisiting an earlier post, including after End", () => {
    const current = view();
    current.snapshot.stats.viewedPostIds = ["a", "b", "c", "d", "e", "f"];
    current.snapshot.stats.viewedCount = 6;
    for (const ending of [undefined, "early"] as const) {
      overlay.setView(current, ending);
      expect(find(".status").hidden).toBe(true);
      expect(find(".count .sr").textContent).toBe("6 of 10 seen");
      expect(find(".count [aria-hidden]").textContent?.replace(/\s/g, "")).toBe("6/10");
    }
    overlay.setView(current, "daily");
    expect(find(".status").textContent).toBe("Resets at midnight.");
  });

  it("leaves next in place when finished and keeps close separate", () => {
    const current = view();
    overlay.setView(current);
    const next = find('[aria-label="Next post"]');
    next.click();
    expect(callbacks.onNext).toHaveBeenCalledOnce();
    current.navigation.canNext = false;
    overlay.setView(current, "early");
    expect(next).toBe(find('[aria-label="Next post"]'));
    expect(next.disabled).toBe(true);
    next.click();
    expect(callbacks.onCloseTab).not.toHaveBeenCalled();
    expect(find(".result").textContent).toContain("Session ended");
    find(".result button").click();
    expect(callbacks.onCloseTab).toHaveBeenCalledOnce();
  });

  it("dismisses post options with Escape and restores focus", () => {
    overlay.setView(view());
    const more = find('[aria-label="More actions"]');
    more.click();
    expect(shadow.activeElement).toBe(find(".menu button"));
    find(".menu").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(find(".menu").hidden).toBe(true);
    expect(shadow.activeElement).toBe(more);
  });

  it("focuses Settings when the post is already bookmarked", () => {
    vi.mocked(callbacks.isBookmarked).mockReturnValue(true);
    overlay.setView(view());
    find('[aria-label="More actions"]').click();
    expect(find(".menu button").disabled).toBe(true);
    expect(shadow.activeElement?.textContent).toBe("Settings");
  });
});
