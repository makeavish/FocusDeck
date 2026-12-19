import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyUsageDelta, isDailyLimitReached, localDateKey, normalizeUsageForDate } from "@/core/daily-counter";
import { STORAGE_KEYS } from "@/shared/constants";
import type { OverlayCallbacks } from "@/content/overlay/overlay";
import type { Recovery } from "@/content/overlay/chooser";
import type { DeckViewState } from "@/core/deck-engine";
import type { SessionSnapshot } from "@/types/session";
import type { PostHandle } from "@/types/adapter";
import type { DailyContext, DailyViewResult, RuntimeMessage } from "@/types/messages";

const state = vi.hoisted(() => ({
  items: [] as PostHandle[], following: false,
  context: { limits: { global: { maxPosts: 100 }, perSite: {} }, usage: { dateKey: "", global: { postsViewed: 0 }, perSite: {} } } as DailyContext,
  overlay: null as { callbacks: OverlayCallbacks; recovery: Recovery | null; prompt: boolean; daily: boolean; view: DeckViewState | null; status: string | null } | null,
  storageListener: null as ((changes: Record<string, unknown>, area: string) => void) | null,
  messageListener: null as ((message: RuntimeMessage) => Promise<unknown>) | null,
  contextRead: null as (() => Promise<DailyContext>) | null,
  viewRead: null as (() => Promise<DailyViewResult>) | null,
  snapshot: null as SessionSnapshot | null,
  clears: 0,
  scans: 0,
  claimRead: null as ((sessionId?: string) => Promise<SessionSnapshot | null>) | null,
  commitRead: null as (() => Promise<DailyViewResult>) | null,
  claims: [] as (string | undefined)[],
  reservations: [] as string[],
  dailyModalShows: 0,
  acknowledgments: [] as { progressKey: string }[],
  runtimeId: "focusdeck-test" as string | undefined,
  focusItem: vi.fn((_post: PostHandle) => undefined),
  notInterested: vi.fn((_post: PostHandle) => ({ ok: true })),
  unmounted: 0
}));

vi.mock("@/shared/browser-polyfill", () => ({ browserApi: {
  runtime: {
    get id() { return state.runtimeId; },
    onMessage: { addListener: (listener: typeof state.messageListener) => { state.messageListener = listener; } }
  },
  storage: { onChanged: { addListener: (listener: typeof state.storageListener) => { state.storageListener = listener; } } }
} }));
vi.mock("@/shared/storage", () => ({
  getSessionConfig: async () => ({ themeMode: "system", postLimit: 20, minimalMode: true }),
  getSiteSettings: async () => ({ enabled: true, hideDistractingElements: false, bypassFollowingFeed: true })
}));
vi.mock("@/shared/runtime-state", () => ({
  getDailyContext: async () => {
    if (state.contextRead) return state.contextRead();
    state.context.usage = normalizeUsageForDate(state.context.usage, localDateKey());
    return structuredClone(state.context);
  },
  reserveDailyView: async (view: { requestId: string }) => {
    state.reservations.push(view.requestId);
    return state.viewRead ? state.viewRead() : ({ ...structuredClone(state.context), allowed: !isDailyLimitReached(state.context.limits, normalizeUsageForDate(state.context.usage, localDateKey()), "x") });
  },
  commitDailyView: async (view: { progressKey: string; postId: string }) => {
    if (state.commitRead) return state.commitRead();
    if (state.snapshot && !state.snapshot.stats.viewedPostIds.includes(view.progressKey)) {
      state.context.usage = applyUsageDelta(normalizeUsageForDate(state.context.usage, localDateKey()), "x", { postsViewed: 1 });
      state.snapshot.stats.viewedPostIds.push(view.progressKey);
      state.snapshot.stats.viewedCount = state.snapshot.stats.viewedPostIds.length;
      state.snapshot.focusedPostId = view.postId;
    }
    return { ...structuredClone(state.context), allowed: true };
  },
  releaseDailyView: async () => ({ ...structuredClone(state.context), allowed: true }),
  acknowledgeDailyView: async (view: { progressKey: string }) => {
    state.acknowledgments.push(view);
    if (state.snapshot) state.snapshot.pendingPresentations = state.snapshot.pendingPresentations?.filter((pending) => pending.progressKey !== view.progressKey);
  },
  claimSessionSnapshot: async (_siteId: string, sessionId?: string) => {
    state.claims.push(sessionId);
    return state.claimRead ? state.claimRead(sessionId) : structuredClone(state.snapshot);
  },
  saveOwnedSessionSnapshot: async (snapshot: SessionSnapshot) => { state.snapshot = structuredClone(snapshot); return snapshot; },
  clearOwnedSessionSnapshot: async () => { state.clears += 1; state.snapshot = null; }
}));
vi.mock("@/adapters/x-adapter", () => ({ XAdapter: class {
  id = "x";
  name = "X";
  isSupportedUrl = () => true;
  isFeedPage = (url: string) => new URL(url).pathname === "/home";
  isDetailPage = (url: string) => url.includes("/status/");
  getFeedItems = () => { state.scans += 1; return state.items; };
  getProgressKey = (handle: PostHandle) => handle.id.startsWith("provisional-") ? null : handle.id;
  getHandleId = (element: HTMLElement) => state.items.find((item) => item.element === element)?.id ?? null;
  getPostMeta = () => null;
  focusItem = state.focusItem;
  notInterested = state.notInterested;
} }));
vi.mock("@/content/following-bypass", () => ({
  isFollowingBypassActive: (_settings: unknown, feed: boolean) => feed && state.following,
  shouldPauseFollowingBypass: (phase: string) => phase === "active",
  shouldResumeFromFollowingBypass: (phase: string, reason: string) => phase === "paused" && reason === "followingBypass",
  shouldSuppressFollowingLimitUi: (bypass: boolean) => bypass
}));
vi.mock("@/content/overlay/overlay", () => ({ OverlayController: class {
  prompt = false;
  daily = false;
  status: string | null = null;
  view: DeckViewState | null = null;
  recovery: Recovery | null = null;
  constructor(public callbacks: OverlayCallbacks) { state.overlay = this; }
  mount() {}
  unmount() { state.unmounted += 1; }
  scheduleLayout() {}
  setWaiting() {}
  setRecovery(recovery: Recovery) { this.recovery = recovery; this.prompt = true; }
  setView(view: DeckViewState | null) {
    if (view) { this.recovery = null; this.prompt = this.daily = false; }
    this.view = view;
  }
  setPromptVisible(visible: boolean) { this.prompt = visible; this.recovery = null; }
  setDailyLimitReached(visible: boolean) {
    if (visible) { state.dailyModalShows += 1; this.prompt = false; }
    this.daily = visible;
  }
  isPromptOrDailyLimitVisible() { return this.prompt || this.daily; }
  setThemeMode() {}
  setStatus(message: string | null) { this.status = message; }
  setPromptPostLimitCap() {}
  setDailyLimitContext() {}
} }));

class FixtureElement {
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  media: FixtureElement | null = null;
  id = "";
  tagName = "ARTICLE";
  scrollHeight = 1000;
  clientHeight = 600;
  scrollTop = 0;
  isConnected = true;
  isContentEditable = false;
  parentElement: FixtureElement | null = null;
  classList = { contains: () => false };
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  hasAttribute(name: string) { return this.attributes.has(name); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  remove() { this.isConnected = false; }
  top = 0;
  height = 120;
  getBoundingClientRect() { return { top: this.top, bottom: this.top + this.height, left: 0, height: this.height }; }
  matches(selector: string) { return (this.tagName === "ARTICLE" && selector.includes("article")) ||
    (this.tagName === "VIDEO" && selector.includes("video")) || (this.getAttribute("role") === "tab" && selector.includes("[role='tab']")); }
  closest(selector: string): FixtureElement | null {
    let element: FixtureElement | null = this;
    while (element) {
      if (element.matches(selector)) return element;
      element = element.parentElement;
    }
    return null;
  }
  contains(node: unknown) { return node === this || node === this.media; }
  querySelector(selector: string) { return selector === "video" ? this.media : null; }
  querySelectorAll(selector: string) { return selector === "video" && this.media ? [this.media] : []; }
  addEventListener() {}
  removeEventListener() {}
}
class FixtureMedia extends FixtureElement {
  tagName = "VIDEO";
  preload = "metadata";
  playsInline = false;
  ended = false;
}
class FixtureObserver {
  static instances: FixtureObserver[] = [];
  target: unknown;
  options: MutationObserverInit | null = null;
  constructor(readonly callback: (records: MutationRecord[]) => void) { FixtureObserver.instances.push(this); }
  observe(target: unknown, options: MutationObserverInit) { this.target = target; this.options = options; }
  disconnect() {}
}

let doc: { documentElement: FixtureElement; visibilityState: string };
let events: Map<string, ((event: unknown) => void)[]>;
let location: { href: string };

function handle(id: string): PostHandle {
  return { id, element: new FixtureElement() as unknown as HTMLElement };
}
async function settle(): Promise<void> {
  for (let i = 0; i < 60; i += 1) await Promise.resolve();
}
async function navigate(url: string): Promise<void> {
  location.href = url;
  history.pushState(null, "", url);
  await settle();
}
function mutation(target: HTMLElement, type = "attributes") {
  FixtureObserver.instances[0].callback([{ type, target, addedNodes: [target], removedNodes: [] } as unknown as MutationRecord]);
}
async function start(postLimit = 20): Promise<void> {
  await state.messageListener!({ type: "focusdeck:start-session", payload: { postLimit } });
  await settle();
}


function pressKey(key: string, repeat = false): void {
  for (const callback of events.get("keydown") ?? []) callback({ key, repeat, target: null, composedPath: () => [], preventDefault() {}, stopPropagation() {} });
}

function nextPost(): void {
  pressKey("j");
}

async function scrollFeed(top: number): Promise<void> {
  doc.documentElement.scrollTop = top;
  for (const callback of events.get("scroll") ?? []) callback({ type: "scroll" });
  await vi.advanceTimersByTimeAsync(32);
}

function expectReadable(element: HTMLElement): void {
  for (const attribute of ["data-focusdeck-locked", "data-focusdeck-hidden", "data-focusdeck-dimmed", "data-focusdeck-post-limit-blocked"]) {
    expect(element.hasAttribute(attribute), attribute).toBe(false);
  }
  expect(Boolean(element.inert)).toBe(false);
}

function clickPrevented(element: HTMLElement): boolean {
  const event = { target: element, preventDefault: vi.fn(), stopPropagation() {} };
  for (const callback of events.get("click") ?? []) callback(event);
  return event.preventDefault.mock.calls.length > 0;
}

describe("content runtime gating and route reconciliation", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    state.following = false;
    state.context = { limits: { global: { maxPosts: 100 }, perSite: {} }, usage: { dateKey: localDateKey(), global: { postsViewed: 0 }, perSite: {} } };
    state.contextRead = null;
    state.viewRead = null;
    state.snapshot = null;
    state.clears = 0;
    state.scans = 0;
    state.runtimeId = "focusdeck-test";
    state.unmounted = 0;
    state.focusItem.mockClear();
    state.notInterested.mockClear();
    state.acknowledgments = [];
    state.dailyModalShows = 0;
    state.claimRead = null;
    state.commitRead = null;
    state.claims = [];
    state.reservations = [];
    await openFeedTab();
  });

  async function openFeedTab(): Promise<void> {
    vi.resetModules();
    events = new Map();
    state.items = [handle("a"), handle("b")];
    state.overlay = null;
    FixtureObserver.instances = [];
    location = { href: "https://x.com/home" };
    const root = new FixtureElement();
    const styles: FixtureElement[] = [];
    doc = { documentElement: root, visibilityState: "visible" };
    const eventTarget = {
      addEventListener: (type: string, callback: (event: unknown) => void) => {
        events.set(type, [...events.get(type) ?? [], callback]);
      },
      removeEventListener: (type: string, callback: (event: unknown) => void) => {
        events.set(type, events.get(type)?.filter((item) => item !== callback) ?? []);
      }
    };
    vi.stubGlobal("document", {
      ...doc, ...eventTarget, get visibilityState() { return doc.visibilityState; }, body: root, scrollingElement: root,
      head: { append: (style: FixtureElement) => styles.push(style) },
      createElement: () => new FixtureElement(),
      getElementById: (id: string) => styles.find((style) => style.id === id),
      querySelector: () => null,
      querySelectorAll: (selector: string) => {
        const match = selector.match(/^\[([^=]+)='true'\]$/);
        return match ? state.items.map((item) => item.element).filter((element) => element.getAttribute(match[1]) === "true") : [];
      }
    });
    vi.stubGlobal("window", {
      ...eventTarget, location, innerHeight: 600, scrollY: 0, pageYOffset: 0,
      setTimeout, clearTimeout, setInterval, clearInterval,
      requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 16),
      cancelAnimationFrame: clearTimeout
    });
    vi.stubGlobal("history", { pushState: () => undefined, replaceState: () => undefined });
    vi.stubGlobal("Node", FixtureElement);
    vi.stubGlobal("Element", FixtureElement);
    vi.stubGlobal("HTMLElement", FixtureElement);
    vi.stubGlobal("HTMLMediaElement", FixtureMedia);
    vi.stubGlobal("MutationObserver", FixtureObserver);
    await import("./index");
    await settle();
  }

  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("sends feedback once on X and ignores key repeat and stale button targets", async () => {
    await start();
    const [first] = state.items;
    pressKey("x");
    pressKey("x", true);
    await settle();
    expect(state.notInterested).toHaveBeenCalledOnce();
    expect(state.notInterested.mock.calls[0][0].id).toBe(first.id);
    expect(state.overlay?.view?.snapshot.stats.actions.notInterested).toBe(1);
    nextPost();
    await settle();
    state.overlay!.callbacks.onAction("notInterested", first);
    await vi.advanceTimersByTimeAsync(1200);
    expect(state.notInterested).toHaveBeenCalledOnce();
    expect(state.overlay?.status).toBe("The post changed. Try again.");
  });

  it("locks newly inserted idle cards and observes a stable ancestor", () => {
    expect(state.overlay?.prompt).toBe(true);
    const inserted = handle("c");
    state.items.push(inserted);
    mutation(inserted.element, "childList");
    expect(inserted.element.getAttribute("data-focusdeck-locked")).toBe("true");
    expect(FixtureObserver.instances[0].target).toBe(doc.documentElement);
    expect(FixtureObserver.instances[0].options).toMatchObject({ attributes: true, characterData: true });
  });

  it("resumes after a photo closes over a live timeline and the reader returns through Following", async () => {
    await start();
    await navigate("https://x.com/alice/status/123/photo/1");
    expect(state.overlay?.view).toBeNull();
    // A timestamp on the original timeline updates behind the viewer.
    mutation(state.items[1].element);
    state.following = true;
    await navigate("https://x.com/home");
    expect(state.items[0].element.hasAttribute("data-focusdeck-hidden")).toBe(false);
    state.following = false;
    mutation(state.items[0].element);
    await vi.advanceTimersByTimeAsync(20);
    await settle();
    expect(state.overlay?.view?.snapshot.phase).toBe("active");
    expect(state.items[1].element.getAttribute("data-focusdeck-hidden")).toBe("true");
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("never counts a reply while X still shows the thread at the Home URL", async () => {
    await start();
    const timeline = state.items;
    await navigate("https://x.com/alice/status/123");
    mutation(timeline[0].element);
    state.items = [handle("a"), handle("reply")];
    mutation(state.items[1].element);
    await navigate("https://x.com/home");
    await vi.advanceTimersByTimeAsync(400);
    nextPost();
    await settle();
    expect(state.overlay?.view).toBeNull();
    expect(state.items[1].element.hasAttribute("data-focusdeck-locked")).toBe(true);
    expect(state.reservations).toHaveLength(1);
    state.items = timeline;
    mutation(timeline[0].element);
    await vi.advanceTimersByTimeAsync(30);
    expectReadable(timeline[0].element);
    nextPost();
    await settle();
    expect(state.acknowledgments.map(view => view.progressKey)).toEqual(["a", "b"]);
  });

  it("keeps neighboring posts hidden through focused video interactions", async () => {
    await start();
    const focused = state.items[0].element as unknown as FixtureElement;
    focused.media = new FixtureMedia();
    const event = { target: focused.media, preventDefault() {}, stopPropagation() {} };
    for (const type of ["pointerdown", "play", "pause", "click"]) {
      for (const callback of events.get(type) ?? []) callback(event);
      await vi.advanceTimersByTimeAsync(20);
      expect(state.items[1].element.getAttribute("data-focusdeck-hidden")).toBe("true");
      expect(state.items[1].element.hasAttribute("data-focusdeck-focused")).toBe(false);
    }
  });

  it("keeps the focused post shown while its own video player mutates", async () => {
    await start();
    await vi.advanceTimersByTimeAsync(20); await settle();
    const element = state.items[0].element;
    expect(element.getAttribute("data-focusdeck-focused")).toBe("true");
    for (let i = 0; i < 5; i += 1) {
      mutation(element);
      expect(element.getAttribute("data-focusdeck-focused")).toBe("true");
      expect(element.hasAttribute("data-focusdeck-hidden")).toBe(false);
    }
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(element.getAttribute("data-focusdeck-focused")).toBe("true");
    expect(state.items[1].element.getAttribute("data-focusdeck-hidden")).toBe("true");
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it.each(["target", "End"])("lets the reader scroll back through seen posts after %s without another charge", async (finish) => {
    const [first, last] = state.items.map(item => item.element);
    const unseen = handle("c");
    state.items.push(unseen);
    await start(finish === "target" ? 2 : 10);
    expect(last.hasAttribute("data-focusdeck-hidden")).toBe(true);
    nextPost();
    await settle();
    if (finish === "End") state.overlay!.callbacks.onEnd();
    await vi.advanceTimersByTimeAsync(32);

    expect(state.overlay?.view?.focusedHandle?.id).toBe("b");
    expectReadable(first);
    expectReadable(last);
    mutation(first);
    expectReadable(first);
    expect(unseen.element.inert).toBe(true);

    // X can recycle the earlier row and restore it after the scroll ends.
    state.focusItem.mockClear();
    (first as unknown as FixtureElement).top = 200;
    (last as unknown as FixtureElement).top = 340;
    state.items[0] = { id: "replacement", element: first };
    mutation(first);
    expect(first.inert).toBe(true);
    await scrollFeed(120);
    expect(state.overlay?.view?.focusedHandle?.id).toBe("b");
    state.items[0] = { id: "a", element: first };
    mutation(first);
    await vi.advanceTimersByTimeAsync(32);
    expect(state.overlay?.view?.focusedHandle?.id).toBe("a");
    expect(state.overlay?.view?.navigation).toEqual({ canPrevious: false, canNext: true });
    expect(state.focusItem).not.toHaveBeenCalled();
    pressKey("x");
    await settle();
    expect(state.notInterested.mock.calls[0][0].id).toBe("a");
    nextPost();
    mutation(first);
    await vi.advanceTimersByTimeAsync(300);
    expect(state.overlay?.view?.focusedHandle?.id).toBe("b");
    expectReadable(first);
    expectReadable(last);
    expect(clickPrevented(unseen.element)).toBe(true);
    expect(state.snapshot).toBeNull();
    expect(state.reservations).toHaveLength(2);
    expect(state.context.usage.global.postsViewed).toBe(2);
  });

  it("disables post actions past the last seen row until the reader scrolls back", async () => {
    await start(2);
    nextPost();
    await settle();
    const [first, last] = state.items.map(item => item.element as unknown as FixtureElement);
    first.top = -1200;
    last.top = -800;
    await scrollFeed(1400);
    expect(state.overlay?.view?.focusedHandle?.id).toBeUndefined();
    expect(state.overlay?.view?.navigation).toEqual({ canPrevious: true, canNext: false });
    pressKey("x");
    await settle();
    expect(state.notInterested).not.toHaveBeenCalled();
    first.top = 100;
    last.top = 420;
    await scrollFeed(0);
    expect(state.overlay?.view?.focusedHandle?.id).toBe("a");
    expect(state.reservations).toHaveLength(2);
  });

  it("keeps the finished session on returning from a thread", async () => {
    await start(1);
    expectReadable(state.items[0].element);
    await navigate("https://x.com/alice/status/123");
    await navigate("https://x.com/home");
    expect(state.overlay?.prompt).toBe(false);
    expect(state.overlay?.daily).toBe(false);
    expect(state.overlay?.view?.snapshot.phase).toBe("completed");
    expectReadable(state.items[0].element);
    expect(state.items[1].element.inert).toBe(true);
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it.each([
    { trigger: "the last session post", dailyCap: 1 },
    { trigger: "a later view in another tab", dailyCap: 2 }
  ])("keeps a completed session browsable after raising the daily cap reached by $trigger", async ({ dailyCap }) => {
    state.context.limits.global.maxPosts = dailyCap;
    await start(1);
    if (dailyCap === 2) {
      state.context.usage = applyUsageDelta(state.context.usage, "x", { postsViewed: 1 });
      state.storageListener!({ [STORAGE_KEYS.dailyUsage]: {} }, "local");
      await settle();
    }
    expect(state.overlay?.daily).toBe(false);
    state.context.limits.global.maxPosts = dailyCap + 1;
    state.storageListener!({ [STORAGE_KEYS.dailyLimits]: {} }, "local");
    await settle();
    const [viewed, unseen] = state.items.map(({ element }) => element);
    expect(state.overlay?.prompt).toBe(false);
    expectReadable(viewed);
    expect(unseen.inert).toBe(true);
    nextPost();
    await settle();
    expect(state.reservations).toHaveLength(1);
    expect(state.context.usage.global.postsViewed).toBe(dailyCap);

    await navigate("https://x.com/alice/status/123");
    await navigate("https://x.com/home");
    expect(state.overlay?.prompt).toBe(false);
    expect(state.overlay?.daily).toBe(false);
    expect(state.overlay?.view?.snapshot.phase).toBe("completed");
    expectReadable(state.items[0].element);
    expect(state.items[1].element.inert).toBe(true);
  });

  it("removes all gating once the extension context is invalidated", async () => {
    await start();
    await vi.advanceTimersByTimeAsync(20); await settle();
    const [focused, neighbor] = state.items.map((item) => item.element);
    expect(neighbor.getAttribute("data-focusdeck-hidden")).toBe("true");

    state.runtimeId = undefined;
    await vi.advanceTimersByTimeAsync(250); await settle();
    expect(focused.hasAttribute("data-focusdeck-focused")).toBe(false);
    expect(neighbor.hasAttribute("data-focusdeck-hidden")).toBe(false);
    expect(state.unmounted).toBe(1);

    mutation(neighbor);
    await vi.advanceTimersByTimeAsync(20); await settle();
    expect(neighbor.hasAttribute("data-focusdeck-hidden")).toBe(false);
    expect(neighbor.hasAttribute("data-focusdeck-locked")).toBe(false);
  });

  it("hides blocking modals and unlocks scroll when leaving a daily-blocked feed", async () => {
    state.context.usage.global.postsViewed = 100;
    state.storageListener!({ [STORAGE_KEYS.dailyUsage]: {} }, "local");
    await settle();
    expect(state.overlay?.daily).toBe(true);
    await navigate("https://x.com/alice");
    expect(state.overlay?.daily).toBe(false);
    expect(state.overlay?.prompt).toBe(false);
    expect(doc.documentElement.style.overflow).not.toBe("hidden");
  });

  it("offers to close a fresh tab at the cap even if a resumable session has viewed the same post", async () => {
    await start();
    state.context.limits.global.maxPosts = 1;
    state.storageListener!({ [STORAGE_KEYS.dailyLimits]: {} }, "local");
    await settle();
    expectReadable(state.items[0].element);
    expect(state.snapshot?.stats.viewedPostIds).toEqual(["a"]);

    await openFeedTab();
    expect(state.overlay?.daily).toBe(true);
    expect(state.overlay?.prompt).toBe(false);
    expect(state.items.every(({ element }) => element.hasAttribute("data-focusdeck-locked"))).toBe(true);
    expect(state.reservations).toHaveLength(1);
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it.each([20, 2])("keeps already-viewed posts readable when the daily cap is reached (session target %i)", async (target) => {
    const [first, last] = state.items.map(({ element }) => element);
    const unseen = handle("c");
    state.items.push(unseen);
    await start(target);
    state.context.limits.global.maxPosts = 2;
    state.storageListener!({ [STORAGE_KEYS.dailyLimits]: {} }, "local");
    await settle();
    nextPost();
    await settle();

    expect(state.dailyModalShows).toBe(0);
    expect(state.overlay?.prompt).toBe(false);
    expect(doc.documentElement.style.overflow).not.toBe("hidden");
    expectReadable(first);
    expectReadable(last);
    state.overlay!.callbacks.onPrevious();
    await settle();
    expectReadable(first);
    expectReadable(last);
    expect(state.overlay?.view?.focusedHandle?.id).toBe("a");
    expect(clickPrevented(first)).toBe(false);
    expect(clickPrevented(last)).toBe(false);
    expect(unseen.element.inert).toBe(true);
    expect(clickPrevented(unseen.element)).toBe(true);

    state.items[0] = { id: "unseen", element: first };
    mutation(first);
    expect(first.inert).toBe(true);
    state.items[0] = { id: "a", element: first };
    mutation(first);
    await vi.advanceTimersByTimeAsync(32);
    expectReadable(first);
    nextPost();
    await settle();
    expectReadable(last);
    expectReadable(first);
    expect(state.overlay?.view?.focusedHandle?.id).toBe("b");
    nextPost();
    await settle();
    expect(state.reservations).toHaveLength(2);
    expect(state.context.usage.global.postsViewed).toBe(2);

    // Resetting the daily cap outside the readable rows must preserve the last real post.
    state.focusItem.mockClear();
    (first as unknown as FixtureElement).top = -1200;
    (last as unknown as FixtureElement).top = -800;
    await scrollFeed(1400);
    expect(state.overlay?.view?.focusedHandle?.id).toBeUndefined();
    state.context.limits.global.maxPosts = 10;
    state.storageListener!({ [STORAGE_KEYS.dailyLimits]: {} }, "local");
    await settle();
    expectReadable(last);
    if (target === 2) {
      expectReadable(first);
      expect(state.focusItem).not.toHaveBeenCalled();
    } else {
      expect(first.hasAttribute("data-focusdeck-hidden")).toBe(true);
      expect(state.overlay?.view?.focusedHandle?.id).toBe("b");
      expect(state.focusItem.mock.calls.map(([post]) => post.id)).toEqual(["b"]);
    }
  });

  it.each([20, 1])("preserves viewed posts across details and Following at the daily cap (session target %i)", async (target) => {
    state.context.limits.perSite.x = { maxPosts: 1 };
    await start(target);
    const [viewed, unseen] = state.items.map(({ element }) => element);
    await navigate("https://x.com/alice/status/123");
    expect(state.overlay?.daily).toBe(false);
    await navigate("https://x.com/home");
    await vi.advanceTimersByTimeAsync(32);
    expectReadable(viewed);
    expect(unseen.inert).toBe(true);

    state.following = true;
    mutation(viewed);
    await vi.advanceTimersByTimeAsync(32);
    expectReadable(unseen);
    state.following = false;
    mutation(viewed);
    await vi.advanceTimersByTimeAsync(32);
    expectReadable(viewed);
    expect(unseen.inert).toBe(true);
    expect(state.dailyModalShows).toBe(0);
    expect(state.overlay?.prompt).toBe(false);
    expect(state.reservations).toHaveLength(1);
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("propagates changed limits and usage resets to active tabs", async () => {
    await start();
    state.context.limits.global.maxPosts = 1;
    state.storageListener!({ [STORAGE_KEYS.dailyLimits]: {} }, "local");
    await settle();
    expect(state.overlay?.daily).toBe(false);
    expectReadable(state.items[0].element);
    expect(state.items[1].element.inert).toBe(true);
    state.context.usage = { dateKey: localDateKey(), global: { postsViewed: 0 }, perSite: {} };
    state.storageListener!({ [STORAGE_KEYS.dailyUsage]: {} }, "local");
    await settle();
    expect(state.overlay?.daily).toBe(false);
    expect(state.overlay?.view?.snapshot.phase).toBe("active");
    expect(Boolean(state.items[1].element.inert)).toBe(false);
    nextPost();
    await settle();
    expect(state.acknowledgments.map(({ progressKey }) => progressKey)).toEqual(["a", "b"]);
    expectReadable(state.items[1].element);
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("restores the next-post shortcut after visiting details and raising the daily cap", async () => {
    await start();
    state.context.limits.perSite.x = { maxPosts: 1 };
    state.storageListener!({ [STORAGE_KEYS.dailyLimits]: {} }, "local");
    await settle();
    const sessionId = state.snapshot!.sessionId;
    await navigate("https://x.com/alice/status/123");
    await navigate("https://x.com/home");
    expectReadable(state.items[0].element);
    expect(state.items[1].element.inert).toBe(true);
    state.context.limits.perSite.x.maxPosts = 2;
    state.storageListener!({ [STORAGE_KEYS.dailyLimits]: {} }, "local");
    await settle();
    expect(state.overlay?.view?.snapshot).toMatchObject({ sessionId, phase: "active" });
    nextPost();
    await settle();
    expect(state.acknowledgments.map(({ progressKey }) => progressKey)).toEqual(["a", "b"]);
    expect(state.context.usage.global.postsViewed).toBe(2);
  });

  it("waits for the first post to be presented when its daily usage notification precedes the commit response", async () => {
    state.context.limits.global.maxPosts = 1;
    let finish!: (result: DailyViewResult) => void;
    state.commitRead = () => new Promise((resolve) => { finish = resolve; });
    const starting = start();
    await settle();
    state.context.usage = applyUsageDelta(state.context.usage, "x", { postsViewed: 1 });
    state.snapshot!.stats.viewedPostIds = ["a"];
    state.snapshot!.stats.viewedCount = 1;
    state.snapshot!.focusedPostId = "a";
    state.storageListener!({ [STORAGE_KEYS.dailyUsage]: {} }, "local");
    await settle();
    expect(state.dailyModalShows).toBe(0);
    expect(state.items.every(({ element }) => element.hasAttribute("data-focusdeck-locked"))).toBe(true);
    finish({ ...structuredClone(state.context), allowed: true });
    await starting;
    expect(state.dailyModalShows).toBe(0);
    expectReadable(state.items[0].element);
    expect(state.items[1].element.inert).toBe(true);
    expect(state.acknowledgments.map(({ progressKey }) => progressKey)).toEqual(["a"]);
    expect(state.reservations).toHaveLength(1);
  });

  it("cancels the shared start retry when stopped during feed loading", async () => {
    state.items = [];
    const first = state.messageListener!({ type: "focusdeck:start-session" });
    const second = state.messageListener!({ type: "focusdeck:start-session" });
    await settle();
    await state.messageListener!({ type: "focusdeck:stop-session" });
    await vi.advanceTimersByTimeAsync(150);
    expect(await first).toEqual({ ok: false, data: { started: false } });
    expect(await second).toEqual({ ok: false, data: { started: false } });
    expect(state.overlay?.view).toBeNull();
  });

  it("keeps a hydrating card locked until its own post can be counted", async () => {
    const card = state.items[0].element;
    state.items = [{ id: "provisional-1", element: card }];
    const starting = state.messageListener!({ type: "focusdeck:start-session", payload: { postLimit: 2 } });
    await settle();
    state.items[0].id = "provisional-2";
    mutation(card);
    await vi.advanceTimersByTimeAsync(150);
    expect(card.hasAttribute("data-focusdeck-locked")).toBe(true);
    expect(state.context.usage.global.postsViewed).toBe(0);

    state.items[0].id = "a";
    mutation(card);
    await vi.advanceTimersByTimeAsync(150);
    await starting;
    expect(card.hasAttribute("data-focusdeck-focused")).toBe(true);
    expect(state.overlay?.view?.snapshot.stats.viewedPostIds).toEqual(["a"]);
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("explains a held daily allowance and retries a locked first post without user input", async () => {
    state.context.limits.global.maxPosts = 1;
    state.viewRead = async () => ({ ...structuredClone(state.context), allowed: false, denialReason: "limit" });
    await start();
    expect(state.overlay?.status).toContain("Retrying");
    expect(state.reservations).toHaveLength(1);
    expect(state.items[0].element.hasAttribute("data-focusdeck-locked")).toBe(true);

    for (let i = 0; i < 5; i++) {
      mutation(state.items[0].element);
      await vi.advanceTimersByTimeAsync(16);
    }
    expect(state.reservations).toHaveLength(1);
    state.viewRead = null;
    await vi.advanceTimersByTimeAsync(2000);
    expect(state.reservations).toHaveLength(2);
    expect(state.context.usage.global.postsViewed).toBe(1);
    expect(state.overlay?.daily).toBe(false);
    expectReadable(state.items[0].element);
    expect(state.items[1].element.inert).toBe(true);
  });

  it("waits for the tab to become visible before counting a recycled post", async () => {
    await start(2);
    doc.visibilityState = "hidden";
    const card = state.items[0].element;
    state.items[0] = { id: "c", element: card };
    mutation(card);
    await vi.advanceTimersByTimeAsync(20);
    expect(state.context.usage.global.postsViewed).toBe(1);
    expect(card.hasAttribute("data-focusdeck-hidden")).toBe(true);

    doc.visibilityState = "visible";
    for (const callback of events.get("visibilitychange") ?? []) callback({});
    await settle();
    expect(state.context.usage.global.postsViewed).toBe(2);
    expect(card.hasAttribute("data-focusdeck-post-limit-blocked")).toBe(false);
    expect(state.items[1].element.hasAttribute("data-focusdeck-post-limit-blocked")).toBe(true);
  });

  it("recovers the same session if the tab is hidden during its first reservation", async () => {
    let finish!: (result: DailyViewResult) => void;
    state.viewRead = () => new Promise((resolve) => { finish = resolve; });
    const starting = state.messageListener!({ type: "focusdeck:start-session", payload: { postLimit: 3 } });
    await settle();
    const sessionId = state.snapshot!.sessionId;
    doc.visibilityState = "hidden";
    state.viewRead = null;
    finish({ ...structuredClone(state.context), allowed: true });
    await starting;
    expect(state.context.usage.global.postsViewed).toBe(0);
    expect(state.clears).toBe(0);

    doc.visibilityState = "visible";
    for (const callback of events.get("visibilitychange") ?? []) callback({});
    await settle();
    expect(state.overlay?.view?.snapshot).toMatchObject({
      sessionId, config: { postLimit: 3 }, stats: { viewedPostIds: ["a"] }
    });
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("immediately reconciles cards recycled to an unseen identity", async () => {
    await start();
    const element = state.items[0].element;
    state.items[0] = { id: "c", element };
    mutation(element);
    expect(element.getAttribute("data-focusdeck-hidden")).toBe("true");
    await vi.advanceTimersByTimeAsync(20);
    await settle();
    expect(state.overlay?.view?.snapshot.stats.viewedPostIds).toEqual(["a", "c"]);
    expect(state.context.usage.global.postsViewed).toBe(2);
  });
  it("ignores stale prompt reads after navigation away from the feed", async () => {
    await navigate("https://x.com/alice");
    let release!: (context: DailyContext) => void;
    state.contextRead = () => new Promise((resolve) => { release = resolve; });
    location.href = "https://x.com/home";
    history.pushState(null, "", location.href);
    await settle();
    await navigate("https://x.com/bob");
    state.contextRead = null;
    release(structuredClone(state.context));
    await settle();
    expect(state.overlay?.prompt).toBe(false);
    expect(state.overlay?.daily).toBe(false);
    expect(doc.documentElement.style.overflow).not.toBe("hidden");
  });

  it("shares concurrent starts without resetting a newly loaded session", async () => {
    state.items = [];
    const first = state.messageListener!({ type: "focusdeck:start-session", payload: { postLimit: 10 } });
    const second = state.messageListener!({ type: "focusdeck:start-session", payload: { postLimit: 30 } });
    await settle();
    state.items = [handle("a"), handle("b")];
    await vi.advanceTimersByTimeAsync(150);
    expect(await first).toEqual({ ok: true, data: { started: true } });
    expect(await second).toEqual({ ok: true, data: { started: true } });
    expect(state.overlay?.view?.snapshot.config.postLimit).toBe(10);
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("reconciles inertness when completed-session cards are recycled", async () => {
    await start(1);
    const element = state.items[0].element;
    state.items[0] = { id: "c", element };
    mutation(element);
    expect((element as HTMLElement & { inert: boolean }).inert).toBe(true);
    state.items[0] = { id: "a", element };
    mutation(element);
    await vi.advanceTimersByTimeAsync(16);
    expect((element as HTMLElement & { inert: boolean }).inert).toBe(false);
  });

  it("refreshes a midnight-blocked session on tab activation", async () => {
    await start();
    state.context.limits.global.maxPosts = 1;
    state.storageListener!({ [STORAGE_KEYS.dailyLimits]: {} }, "local");
    await settle();
    expect(state.overlay?.daily).toBe(false);
    expectReadable(state.items[0].element);
    expect(state.items[1].element.inert).toBe(true);
    const nextDay = new Date();
    nextDay.setDate(nextDay.getDate() + 1);
    vi.setSystemTime(nextDay);
    for (const callback of events.get("visibilitychange") ?? []) callback({});
    await settle();
    expect(state.overlay?.daily).toBe(false);
    expect(state.overlay?.view?.snapshot.phase).toBe("active");
    expect(state.context.usage.global.postsViewed).toBe(0);
  });

  it.each([true, false])("keeps initial cards locked while a pending view resolves (allowed=%s)", async (allowed) => {
    let release!: (result: DailyViewResult) => void;
    state.viewRead = () => new Promise((resolve) => { release = resolve; });
    const starting = state.messageListener!({ type: "focusdeck:start-session" });
    await settle();
    state.storageListener!({ [STORAGE_KEYS.dailyUsage]: {} }, "local");
    await settle();
    expect(state.items.every((item) => item.element.getAttribute("data-focusdeck-locked") === "true")).toBe(true);
    const usage = { dateKey: localDateKey(), global: { postsViewed: 100 }, perSite: {} };
    state.viewRead = null;
    if (!allowed) {
      state.context.usage = usage;
      state.storageListener!({ [STORAGE_KEYS.dailyUsage]: {} }, "local");
      await settle();
    }
    release({ limits: state.context.limits, usage, allowed });
    await starting; await settle();
    if (!allowed) {
      expect(state.items.every((item) => item.element.getAttribute("data-focusdeck-locked") === "true")).toBe(true);
      expect(state.overlay?.view).toBeNull();
      expect(state.overlay?.daily).toBe(true);
      state.context.usage.global.postsViewed = 0;
      state.storageListener!({ [STORAGE_KEYS.dailyUsage]: {} }, "local");
      await settle();
      expect(state.overlay?.prompt).toBe(true);
      expect(state.overlay?.daily).toBe(false);
      expect(state.context.usage.global.postsViewed).toBe(0);
      expect(state.snapshot).toBeNull();
    }
  });

  it.each([
    { feed: ["a", "b"], focus: "b", seen: 6 },
    { feed: ["b", "last"], focus: "last", seen: 5 },
    { feed: ["provisional-b", "a"], focus: "a", seen: 5 }
  ])("resumes a closed session in one click with $feed loaded", async ({ feed, focus, seen }) => {
    state.snapshot = {
      sessionId: "closed", adapterId: "x", phase: "active", pauseReason: null, focusedPostId: "last",
      config: { themeMode: "system", postLimit: 10, minimalMode: true }, startedAt: 1, updatedAt: 2,
      stats: { viewedPostIds: ["a", "c", "d", "e", "last"], viewedCount: 5, actions: { bookmarked: 0, notInterested: 0, openedDetails: 0 } }
    };
    state.context.usage.global.postsViewed = 5;
    state.claimRead = async id => ({ ...structuredClone(state.snapshot!), requiresResume: !id });
    await openFeedTab();
    expect(state.overlay?.recovery?.kind).toBe("resume");
    expect(state.reservations).toHaveLength(0);

    // X can reorder the feed between showing the prompt and clicking Resume.
    state.items = feed.map(handle);
    state.overlay!.callbacks.onResume();
    await settle();
    expect(state.overlay?.recovery).toBeNull();
    expect(state.overlay?.view?.snapshot).toMatchObject({
      sessionId: "closed", focusedPostId: focus, config: { postLimit: 10 }, stats: { viewedCount: seen }
    });
    expectReadable(state.items.find(item => item.id === focus)!.element);
    expect(state.reservations).toHaveLength(seen - 5);
    expect(state.context.usage.global.postsViewed).toBe(seen);
  });

  it("preserves an interrupted resume when its replacement request resolves after navigation", async () => {
    await navigate("https://x.com/alice/status/10");
    state.snapshot = {
      sessionId: "recoverable", adapterId: "x", phase: "paused", pauseReason: "details", focusedPostId: "missing",
      config: { themeMode: "system", postLimit: 20, minimalMode: true }, startedAt: 1, updatedAt: 2,
      stats: { viewedPostIds: ["missing"], viewedCount: 1, actions: { bookmarked: 0, notInterested: 0, openedDetails: 0 } }
    };
    let release!: (result: DailyViewResult) => void;
    state.viewRead = () => new Promise((resolve) => { release = resolve; });
    await navigate("https://x.com/home");
    expect(state.snapshot.stats.viewedPostIds).toEqual(["missing"]);
    expect(state.overlay?.recovery?.kind).toBe("resume");
    expect(state.reservations).toHaveLength(0);
    state.overlay!.callbacks.onResume();
    await settle();
    await navigate("https://x.com/alice/status/11");
    state.viewRead = null;
    release({ ...structuredClone(state.context), allowed: true });
    await settle();
    expect(state.clears).toBe(0);
    expect(state.snapshot?.sessionId).toBe("recoverable");
    expect(state.snapshot?.stats.viewedPostIds).toEqual(["missing"]);
    expect(state.context.usage.global.postsViewed).toBe(0);
    await navigate("https://x.com/home");
    expect(state.overlay?.recovery?.kind).toBe("resume");
    state.overlay!.callbacks.onResume();
    await settle();
    expect(state.overlay?.view?.snapshot.stats.viewedPostIds).toEqual(["missing", "a"]);
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("finishes the same Resume if X recycles the replacement during its reservation", async () => {
    await start(10);
    await navigate("https://x.com/alice/status/10");
    state.items = [handle("stale")];
    await navigate("https://x.com/home");
    let release!: (result: DailyViewResult) => void;
    state.viewRead = () => new Promise(resolve => { release = resolve; });
    state.overlay!.callbacks.onResume();
    await settle();
    state.items = [handle("fresh")];
    mutation(state.items[0].element);
    await vi.advanceTimersByTimeAsync(30);
    state.viewRead = null;
    release({ ...structuredClone(state.context), allowed: true });
    await vi.advanceTimersByTimeAsync(300);
    expect(state.overlay?.view?.snapshot.stats.viewedPostIds).toEqual(["a", "fresh"]);
    expect(state.context.usage.global.postsViewed).toBe(2);
  });

  it("waits for the refreshed timeline after one Resume and counts only the last available view", async () => {
    state.context.limits.global.maxPosts = 2;
    await start(2);
    await navigate("https://x.com/alice/status/10");
    state.items = [handle("provisional-feed")];
    await navigate("https://x.com/home");
    expect(state.overlay?.recovery?.kind).toBe("resume");
    state.overlay!.callbacks.onResume();
    await vi.advanceTimersByTimeAsync(300);
    expect(state.context.usage.global.postsViewed).toBe(1);

    state.items = [handle("fresh"), handle("extra")];
    mutation(state.items[0].element);
    await vi.advanceTimersByTimeAsync(200);
    expect(state.overlay?.recovery).toBeNull();
    expect(state.overlay?.view?.snapshot.phase).toBe("completed");
    expectReadable(state.items[0].element);
    expect(state.items[1].element.inert).toBe(true);
    expect(state.context.usage.global.postsViewed).toBe(2);
  });

  it("continues on Retry if X took too long to load after Resume", async () => {
    await start();
    await navigate("https://x.com/alice/status/10");
    state.items = [handle("provisional-feed")];
    await navigate("https://x.com/home");
    state.overlay!.callbacks.onResume();
    await vi.advanceTimersByTimeAsync(12_500);
    expect(state.overlay?.prompt).toBe(true);
    expect(state.context.usage.global.postsViewed).toBe(1);

    state.items = [handle("fresh")];
    state.overlay!.callbacks.onResume();
    await settle();
    expect(state.overlay?.view?.snapshot.stats.viewedPostIds).toEqual(["a", "fresh"]);
    expect(state.context.usage.global.postsViewed).toBe(2);
  });

  it.each(["reset", "midnight", "limit edit"] as const)("rechecks allowance on Following return after %s", async (change) => {
    await start();
    state.context.limits.global.maxPosts = 1;
    state.storageListener!({ [STORAGE_KEYS.dailyLimits]: {} }, "local");
    await settle();
    expect(state.overlay?.daily).toBe(false);
    expectReadable(state.items[0].element);
    expect(state.items[1].element.inert).toBe(true);
    state.following = true;
    mutation(state.items[0].element);
    await vi.advanceTimersByTimeAsync(16);
    expect(state.overlay?.daily).toBe(false);
    if (change === "reset") {
      state.context.usage = { dateKey: localDateKey(), global: { postsViewed: 0 }, perSite: {} };
      state.storageListener!({ [STORAGE_KEYS.dailyUsage]: {} }, "local");
    } else if (change === "midnight") {
      const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
      vi.setSystemTime(tomorrow);
      for (const callback of events.get("visibilitychange") ?? []) callback({});
    } else {
      state.context.limits.global.maxPosts = 10;
      state.storageListener!({ [STORAGE_KEYS.dailyLimits]: {} }, "local");
    }
    await settle();
    state.following = false;
    mutation(state.items[0].element);
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(state.overlay?.daily).toBe(false);
    expect(state.overlay?.view?.snapshot.phase).toBe("active");
    expect(state.items[1].element.getAttribute("data-focusdeck-hidden")).toBe("true");
    expect(state.context.usage.global.postsViewed).toBe(change === "limit edit" ? 1 : 0);
  });

  it("coalesces repeated mutations without synchronous feed scans and immediately gates reused cards", async () => {
    await start();
    await vi.advanceTimersByTimeAsync(20);
    state.scans = 0;
    const element = state.items[0].element;
    state.items[0] = { id: "c", element };
    for (let i = 0; i < 10; i += 1) mutation(element);
    expect(state.scans).toBe(0);
    expect(element.getAttribute("data-focusdeck-hidden")).toBe("true");
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(state.context.usage.global.postsViewed).toBe(2);
    const coalescedScans = state.scans;
    state.scans = 0;
    mutation(element);
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(state.scans).toBe(1);
    expect(coalescedScans).toBeGreaterThan(1);
    expect(state.context.usage.global.postsViewed).toBe(2);
  });

  it("gates a tab-only managed-feed return synchronously while fresh allowance is pending", async () => {
    await start();
    const tab = new FixtureElement(); tab.tagName = "DIV"; tab.setAttribute("role", "tab");
    state.following = true;
    mutation(tab as unknown as HTMLElement);
    await vi.advanceTimersByTimeAsync(16); await settle();
    let release!: (context: DailyContext) => void;
    state.contextRead = () => new Promise((resolve) => { release = resolve; });
    state.context.limits.global.maxPosts = 1;
    state.following = false;
    mutation(tab as unknown as HTMLElement);
    expect(state.items.every((item) => item.element.getAttribute("data-focusdeck-locked") === "true")).toBe(true);
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(state.items.every((item) => item.element.getAttribute("data-focusdeck-locked") === "true")).toBe(true);
    state.contextRead = null;
    release(structuredClone(state.context));
    await settle();
    expect(state.overlay?.daily).toBe(false);
    expectReadable(state.items[0].element);
    expect(state.items[1].element.inert).toBe(true);
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("shows the session prompt when switching from Following to For You without a session", async () => {
    const tab = new FixtureElement(); tab.tagName = "DIV"; tab.setAttribute("role", "tab");
    state.following = true;
    mutation(tab as unknown as HTMLElement);
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(state.overlay?.prompt).toBe(false);
    expect(state.items.some((item) => item.element.hasAttribute("data-focusdeck-locked"))).toBe(false);
    state.following = false;
    mutation(tab as unknown as HTMLElement);
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(state.overlay?.prompt).toBe(true);
    expect(state.items.every((item) => item.element.getAttribute("data-focusdeck-locked") === "true")).toBe(true);
    await start();
    expect(state.overlay?.view?.snapshot.phase).toBe("active");
  });

  it("shows the daily-limit dialog when switching from Following to For You at the limit", async () => {
    const tab = new FixtureElement(); tab.tagName = "DIV"; tab.setAttribute("role", "tab");
    state.following = true;
    mutation(tab as unknown as HTMLElement);
    await vi.advanceTimersByTimeAsync(16); await settle();
    state.context.usage.global.postsViewed = 100;
    state.following = false;
    mutation(tab as unknown as HTMLElement);
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(state.overlay?.daily).toBe(true);
    expect(state.overlay?.prompt).toBe(false);
    expect(state.items.every((item) => item.element.getAttribute("data-focusdeck-locked") === "true")).toBe(true);
  });

  it("uses exactly one feed pass for multiple same-frame card updates", async () => {
    await start(); await vi.advanceTimersByTimeAsync(20);
    state.scans = 0;
    for (let i = 0; i < 10; i += 1) mutation(state.items[0].element);
    expect(state.scans).toBe(0);
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(state.scans).toBe(1);
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("serializes reconciliation when a card is recycled again during a pending request", async () => {
    await start(); await vi.advanceTimersByTimeAsync(20);
    const element = state.items[0].element;
    let release!: (result: DailyViewResult) => void;
    state.viewRead = () => new Promise((resolve) => { release = resolve; });
    state.items[0] = { id: "c", element };
    mutation(element);
    await vi.advanceTimersByTimeAsync(16); await settle();
    state.items[0] = { id: "d", element };
    mutation(element);
    expect(element.getAttribute("data-focusdeck-hidden")).toBe("true");
    state.viewRead = null;
    release({ ...structuredClone(state.context), allowed: true });
    await settle();
    expect(state.context.usage.global.postsViewed).toBe(1);
    expect(element.getAttribute("data-focusdeck-hidden")).toBe("true");
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(state.overlay?.view?.snapshot.stats.viewedPostIds).toEqual(["a", "d"]);
    expect(state.context.usage.global.postsViewed).toBe(2);
  });

  it.each(["prepend", "expansion"] as const)("recovers a connected focus moved outside the viewport by %s", async (cause) => {
    await start(); await vi.advanceTimersByTimeAsync(20);
    const original = state.items[0].element as unknown as FixtureElement;
    const visible = state.items[1].element;
    original.top = cause === "prepend" ? 800 : -300;
    if (cause === "prepend") {
      const inserted = handle("inserted");
      (inserted.element as unknown as FixtureElement).top = -200;
      state.items.unshift(inserted);
      mutation(inserted.element, "childList");
    } else mutation(original as unknown as HTMLElement, "childList");
    expect(original.isConnected).toBe(true);
    expect(visible.getAttribute("data-focusdeck-hidden")).toBe("true");
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(state.overlay?.view?.snapshot.focusedPostId).toBe("b");
    expect(visible.getAttribute("data-focusdeck-focused")).toBe("true");
    expect(original.getAttribute("data-focusdeck-hidden")).toBe("true");
    expect(state.overlay?.view?.snapshot.stats.viewedPostIds).toEqual(["a", "b"]);
    expect(state.context.usage.global.postsViewed).toBe(2);
  });

  it("protects an adopted, charged post when only older views are loaded at the cap", async () => {
    await navigate("https://x.com/alice/status/10");
    state.snapshot = {
      sessionId: "unshown", adapterId: "x", phase: "active", pauseReason: null, focusedPostId: "lost",
      config: { themeMode: "system", postLimit: 2, minimalMode: true }, startedAt: 1, updatedAt: 2,
      pendingPresentations: [{ progressKey: "lost", postId: "lost" }],
      stats: { viewedPostIds: ["a", "lost"], viewedCount: 2, actions: { bookmarked: 0, notInterested: 0, openedDetails: 0 } }
    };
    state.claimRead = async id => ({ ...structuredClone(state.snapshot!), requiresResume: !id });
    state.context.limits.global.maxPosts = 2;
    state.context.usage.global.postsViewed = 2;
    await navigate("https://x.com/home");
    expect(state.overlay?.recovery?.kind).toBe("pending");
    expect(state.items.every(item => item.element.hasAttribute("data-focusdeck-locked"))).toBe(true);
    expect(state.clears).toBe(0);
    state.items.push(handle("lost"));
    state.overlay?.callbacks.onResume();
    await settle();
    expect(state.acknowledgments.map(view => view.progressKey)).toEqual(["lost"]);
    expect(state.reservations).toHaveLength(0);
    expectReadable(state.items[2].element);
  });

  it.each([20, 1])("presents and acknowledges recovered charged progress at both caps (target=%s)", async (postLimit) => {
    await navigate("https://x.com/alice/status/10");
    state.snapshot = {
      sessionId: "recoverable", adapterId: "x", phase: "active", pauseReason: null, focusedPostId: "b",
      config: { themeMode: "system", postLimit, minimalMode: true }, startedAt: 1, updatedAt: 2,
      pendingPresentations: [{ progressKey: "b", postId: "b" }],
      stats: { viewedPostIds: ["b"], viewedCount: 1, actions: { bookmarked: 0, notInterested: 0, openedDetails: 0 } }
    };
    state.context.limits.global.maxPosts = 1;
    state.context.usage.global.postsViewed = 1;
    await navigate("https://x.com/home");
    await settle();
    expect(state.context.usage.global.postsViewed).toBe(1);
    expect(state.acknowledgments.map((view) => view.progressKey)).toEqual(["b"]);
    expect(state.overlay?.daily).toBe(false);
    state.storageListener!({ [STORAGE_KEYS.dailyUsage]: {} }, "local");
    await settle();
    expect(state.overlay?.daily).toBe(false);
    expect(state.context.usage.global.postsViewed).toBe(1);
    const recovered = state.items[1].element;
    const media = new FixtureMedia();
    (recovered as unknown as FixtureElement).media = media;
    media.parentElement = recovered as unknown as FixtureElement;
    state.dailyModalShows = 0;
    state.scans = 0;
    mutation(media as unknown as HTMLElement);
    expect(recovered.hasAttribute("data-focusdeck-hidden")).toBe(false);
    await vi.advanceTimersByTimeAsync(16); await settle();
    expect(state.scans).toBeGreaterThan(0);
    expect(state.dailyModalShows).toBe(0);
    expect(state.acknowledgments.map((view) => view.progressKey)).toEqual(["b"]);
    expect(state.context.usage.global.postsViewed).toBe(1);
    expectReadable(recovered);
    expect(state.items[0].element.inert).toBe(true);
    await state.messageListener!({ type: "focusdeck:stop-session" });
    await settle();
    expect(state.overlay?.daily).toBe(true);
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("waits for bfcache ownership reconciliation before allowing progression", async () => {
    await start();
    const sessionId = state.snapshot!.sessionId;
    let reclaim!: (snapshot: SessionSnapshot | null) => void;
    state.claimRead = async (expected) => {
      expect(expected).toBe(sessionId);
      return new Promise((resolve) => { reclaim = resolve; });
    };
    state.claims = [];
    for (const callback of events.get("pageshow") ?? []) callback({ persisted: true });
    await settle();
    expect(state.claims).toEqual([sessionId]);
    nextPost(); await settle();
    expect(state.context.usage.global.postsViewed).toBe(1);
    expect(state.items[1].element.hasAttribute("data-focusdeck-focused")).toBe(false);
    state.claimRead = null;
    reclaim(structuredClone(state.snapshot));
    await settle();
    expect(state.context.usage.global.postsViewed).toBe(2);
    expect(state.items[1].element.getAttribute("data-focusdeck-focused")).toBe("true");
  });

  it("reclaims and reconciles after cancelled navigation without a pageshow event", async () => {
    await start();
    const sessionId = state.snapshot!.sessionId;
    state.snapshot!.stats.viewedPostIds.push("b");
    state.snapshot!.stats.viewedCount = 2;
    state.context.usage.global.postsViewed = 2;
    state.claims = [];
    nextPost(); await settle();
    expect(state.claims).toEqual([sessionId]);
    expect(state.overlay?.view?.snapshot.stats.viewedPostIds).toEqual(["a", "b"]);
    expect(state.context.usage.global.postsViewed).toBe(2);
    expect(state.items[1].element.getAttribute("data-focusdeck-focused")).toBe("true");
  });

  it.each(["pageshow", "progression"] as const)("pauses visibly when surviving-document ownership cannot be reclaimed on %s", async (trigger) => {
    await start();
    state.claimRead = async () => null;
    if (trigger === "pageshow") for (const callback of events.get("pageshow") ?? []) callback({ persisted: true });
    else nextPost();
    await settle();
    expect(state.overlay?.recovery?.kind).toBe("retry");
    expect(state.overlay?.status).toContain("Session ownership is unavailable");
    expect(state.items.every(item => item.element.hasAttribute("data-focusdeck-locked"))).toBe(true);
    expect(state.context.usage.global.postsViewed).toBe(1);
    expect(state.reservations).toHaveLength(1);
  });

  it("retries a legitimately delayed startup commit without leaving a blank locked feed", async () => {
    (state.items[1].element as unknown as FixtureElement).top = 250;
    doc.documentElement.scrollTop = 300;
    state.commitRead = async () => {
      await vi.advanceTimersByTimeAsync(30_001);
      state.commitRead = null;
      return { ...structuredClone(state.context), allowed: false, denialReason: "expired" };
    };
    await start();
    expect(state.reservations).toHaveLength(2);
    expect(state.reservations[1]).not.toBe(state.reservations[0]);
    expect(state.overlay?.view?.snapshot.phase).toBe("active");
    expect(state.items[0].element.getAttribute("data-focusdeck-focused")).toBe("true");
    expect(state.items[0].element.hasAttribute("data-focusdeck-locked")).toBe(false);
    expect(state.overlay?.prompt).toBe(false);
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("shows an explicit retry prompt when startup reservations repeatedly expire", async () => {
    state.commitRead = async () => ({ ...structuredClone(state.context), allowed: false, denialReason: "expired" });
    await start();
    expect(state.reservations).toHaveLength(2);
    expect(state.overlay?.recovery?.snapshot.phase).toBe("paused");
    expect(state.overlay?.prompt).toBe(true);
    expect(state.overlay?.status).toContain("Start the session again to retry");
    expect(state.items.every((item) => item.element.getAttribute("data-focusdeck-locked") === "true")).toBe(true);
    expect(state.context.usage.global.postsViewed).toBe(0);
    state.commitRead = null;
    await start();
    expect(state.overlay?.prompt).toBe(false);
    expect(state.items[0].element.getAttribute("data-focusdeck-focused")).toBe("true");
    expect(state.context.usage.global.postsViewed).toBe(1);
  });

  it("reclaims ownership if an in-flight commit resumes after navigation invalidated it", async () => {
    await start();
    let fail!: (error: Error) => void;
    state.commitRead = () => new Promise((_resolve, reject) => { fail = reject; });
    nextPost(); await settle();
    const sessionId = state.snapshot!.sessionId;
    state.claims = [];
    state.commitRead = null;
    fail(new Error("Session ownership changed."));
    await settle();
    expect(state.claims).toEqual([sessionId, sessionId]);
    expect(state.overlay?.view?.snapshot.phase).toBe("active");
    expect(state.items[1].element.getAttribute("data-focusdeck-focused")).toBe("true");
    expect(state.overlay?.status).not.toBe("Session ownership changed.");
    expect(state.context.usage.global.postsViewed).toBe(2);
  });

});
