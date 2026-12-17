// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuntimeMessage, RuntimeResponse } from "@/types/messages";
import { STORAGE_KEYS } from "@/shared/constants";

const mocks = vi.hoisted(() => ({
  send: vi.fn<(message: RuntimeMessage) => Promise<RuntimeResponse>>(),
  changes: vi.fn()
}));
vi.mock("@/shared/browser-polyfill", () => ({
  browserApi: {
    runtime: { sendMessage: mocks.send },
    tabs: { onRemoved: { addListener: vi.fn() } },
    storage: { onChanged: { addListener: (listener: typeof mocks.changes) => { mocks.changes = listener; } } }
  }
}));

const html = readFileSync("src/settings/settings.html", "utf8");
const field = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const label = (selector: string) => field(selector).textContent;
const usage = { dateKey: "2026-06-01", global: { postsViewed: 24 }, perSite: {} };
const amount = () => field("#sharedDailyLimit");
const apply = () => field("#applyChanges");
let saved: number;

function enter(text: string): void {
  amount().value = text;
  amount().dispatchEvent(new Event("input"));
}

async function settle() {
  await vi.advanceTimersByTimeAsync(1);
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  const cache = new Map<string, string>();
  vi.stubGlobal("localStorage", { setItem: (key: string, value: string) => cache.set(key, value), getItem: (key: string) => cache.get(key) });
  document.documentElement.innerHTML = html;
  saved = 100;
  mocks.send.mockReset().mockImplementation(async message => {
    switch (message.type) {
      case "focusdeck:get-config": return { ok: true, data: { themeMode: "system" } };
      case "focusdeck:get-site-settings": return { ok: true, data: { hideDistractingElements: false, bypassFollowingFeed: false } };
      case "focusdeck:get-daily-context":
        return { ok: true, data: { limits: { global: { maxPosts: saved }, perSite: {} }, usage } };
      case "focusdeck:set-global-limit":
        saved = message.maxPosts;
        return { ok: true, data: { global: { maxPosts: saved }, perSite: {} } };
      case "focusdeck:get-closed-sessions": return { ok: true, data: ["closed-1", "closed-2"] };
      default: return { ok: true };
    }
  });
  await import("./settings");
  await settle();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("daily limit", () => {
  it("never turns a blank or invalid field into an unlimited draft", () => {
    for (const value of ["", "0", "3.5", "100e1", "-1", "9007199254740992"]) {
      enter(value);
      expect(apply().disabled).toBe(true);
      expect(label("#usageSummary")).toBe("24 of 100 seen today");
      expect(amount().getAttribute("aria-invalid")).toBe("true");
    }
    field("#cancel").click();
    expect(amount().value).toBe("100");
    expect(field("#changes").hidden).toBe(true);
  });

  it("requires an explicit action to turn the limit off, then offers the saved default on re-enable", async () => {
    field("#limited").click();
    expect(apply().textContent).toBe("Turn off");
    expect(saved).toBe(100);
    apply().click();
    await settle();
    expect(saved).toBe(0);
    expect(label("#usageSummary")).toBe("24 seen today");
    expect(field("#meter").hidden).toBe(true);
    field("#limited").click();
    expect(amount().value).toBe("100");
    expect(field("#changes").hidden).toBe(false);
  });

  it("warns when applying the draft would lock new posts and refreshes after saving", async () => {
    enter("20");
    expect(label("#limitNote")).toContain("lock");
    expect(label("#usageSummary")).toBe("24 of 100 seen today");
    apply().click();
    await settle();
    expect(label("#usageSummary")).toBe("24 of 20 seen today");
    expect(field("#changes").hidden).toBe(true);
  });

  it("saves the submitted draft once and keeps later edits dirty", async () => {
    let complete!: (value: RuntimeResponse) => void;
    mocks.send.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    enter("42");
    apply().click();
    apply().click();
    enter("51");
    expect(mocks.send.mock.calls.filter(([message]) => message.type === "focusdeck:set-global-limit")).toHaveLength(1);
    expect(mocks.send).toHaveBeenCalledWith({ type: "focusdeck:set-global-limit", previous: 100, maxPosts: 42 });
    complete({ ok: true, data: { global: { maxPosts: 42 } } });
    await settle();
    expect(amount().value).toBe("51");
    expect(label("#usageSummary")).toBe("24 of 42 seen today");
    expect(apply().disabled).toBe(false);
  });

  it("keeps a custom draft through an external update and uses the new limit on Cancel", async () => {
    enter("38");
    saved = 65;
    mocks.changes({ [STORAGE_KEYS.dailyLimits]: {} }, "local");
    await settle();
    expect(amount().value).toBe("38");
    expect(label("#usageSummary")).toBe("24 of 65 seen today");
    field("#cancel").click();
    expect(amount().value).toBe("65");
  });
});

describe("independent preferences", () => {
  it("saves appearance and Following without applying an unfinished limit", async () => {
    enter("");
    field('#bypassFollowingFeed').click();
    field('input[value="dark"]').click();
    await settle();
    expect(mocks.send).toHaveBeenCalledWith({
      type: "focusdeck:set-site-settings", siteId: "x", payload: { bypassFollowingFeed: true }
    });
    expect(mocks.send).toHaveBeenCalledWith({ type: "focusdeck:set-config", payload: { themeMode: "dark" } });
    expect(localStorage.getItem("focusdeck:settings-theme-mode")).toBe("dark");
    expect(document.documentElement.dataset.fdTheme).toBe("dark");
    expect(saved).toBe(100);
    expect(amount().value).toBe("");
  });

  it("rolls back a failed feed change and reports the problem", async () => {
    mocks.send.mockResolvedValueOnce({ ok: false, error: "Couldn’t save preferences." });
    field("#hideDistractingElements").click();
    await settle();
    expect(field("#hideDistractingElements").checked).toBe(false);
    expect(label("#status")).toContain("Couldn’t save");
  });
});
