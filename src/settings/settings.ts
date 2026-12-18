import { millisecondsUntilMidnight } from "@/core/daily-counter";
import { browserApi } from "@/shared/browser-polyfill";
import { DEFAULT_DAILY_LIMITS, STORAGE_KEYS } from "@/shared/constants";
import { countError, posts } from "@/shared/post-count";
import { getDailyContext, request } from "@/shared/runtime-state";
import type { DailyContext, SiteSettings } from "@/types/messages";
import type { DailyLimitsConfig, DailyUsage, SessionConfig, ThemeMode } from "@/types/session";

function find<T extends HTMLElement = HTMLElement>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`Missing element ${selector}`);
  return node;
}

const settings = find<HTMLFieldSetElement>("#settings");
const limit = find<HTMLInputElement>("#sharedDailyLimit");
const limited = find<HTMLInputElement>("#limited");
const apply = find<HTMLButtonElement>("#applyChanges");
const cancel = find<HTMLButtonElement>("#cancel");
const meter = find<HTMLProgressElement>("#meter");
const note = find("#limitNote");
const status = find("#status");
const themes = [...document.querySelectorAll<HTMLInputElement>('input[name="theme"]')];
const quiet = find<HTMLInputElement>("#hideDistractingElements");
const free = find<HTMLInputElement>("#bypassFollowingFeed");
const details = find<HTMLDetailsElement>("#localData");
const reset = find<HTMLButtonElement>("#clearDailyUsage");
const forget = find<HTMLButtonElement>("#clearSnapshot");
const retry = find<HTMLButtonElement>("#retry");
const dialog = find<HTMLDialogElement>("dialog");
const confirm = find<HTMLButtonElement>("dialog .primary");

const defaultLimit = DEFAULT_DAILY_LIMITS.global.maxPosts;
let saved = defaultLimit;
let usage: DailyUsage;
let dirty = false;
let applying = false;
let revision = 0;
let contextRead = 0;
let sessionRead = 0;
let closed: string[] = [];

function report(message: string, error = false): void {
  status.textContent = message;
  status.classList.toggle("invalid", error);
}

function failed(error: unknown): void {
  report(error instanceof Error ? error.message : "Couldn’t update Settings. Try again.", true);
}

function setTheme(theme: ThemeMode): void {
  if (theme === "system") document.documentElement.removeAttribute("data-fd-theme");
  else document.documentElement.dataset.fdTheme = theme;
  for (const input of themes) input.checked = input.value === theme;
  try {
    localStorage.setItem("focusdeck:settings-theme-mode", theme);
  } catch {
    // The preload cache is optional in private windows.
  }
}

function renderDraft(): void {
  const enabled = limited.checked;
  const error = enabled ? countError(limit.value) : "";
  dirty = enabled ? limit.value !== String(saved) || saved === 0 : saved !== 0;
  find("#amount").hidden = !enabled;
  find("#turnOff").hidden = enabled || !dirty;
  find("#changes").hidden = !dirty;
  apply.textContent = enabled ? "Apply" : "Turn off";
  apply.disabled = applying || !dirty || Boolean(error);
  cancel.disabled = applying;
  limit.setAttribute("aria-invalid", String(Boolean(error)));
  note.classList.toggle("invalid", Boolean(error));
  note.textContent = error || (enabled && dirty && Number(limit.value) <= usage.global.postsViewed
    ? "This will lock new feed posts today." : "");
}

function revertDraft(): void {
  limited.checked = saved > 0;
  limit.value = String(saved || defaultLimit);
  renderDraft();
}

function renderUsage(): void {
  const count = usage.global.postsViewed;
  find("#usageSummary").textContent = saved ? `${count} of ${saved} seen today` : `${count} seen today`;
  meter.hidden = saved === 0;
  meter.max = saved || 1;
  meter.value = Math.min(saved, count);
  find("#seen").textContent = `${posts(count)} across all tabs`;
  reset.disabled = count === 0;
}

function receiveContext(context: DailyContext): void {
  const changed = saved !== context.limits.global.maxPosts;
  usage = context.usage;
  saved = context.limits.global.maxPosts;
  renderUsage();
  if (!dirty) revertDraft();
  else {
    renderDraft();
    if (changed && !applying && dirty) report("Daily limit changed in another tab. Check the new limit before applying.", true);
  }
}

async function refreshUsage(): Promise<void> {
  const read = ++contextRead;
  const context = await getDailyContext();
  if (read === contextRead) receiveContext(context);
}

async function load(): Promise<void> {
  retry.hidden = true;
  settings.disabled = true;
  try {
    const [config, site] = await Promise.all([
      request<SessionConfig>({ type: "focusdeck:get-config" }),
      request<SiteSettings>({ type: "focusdeck:get-site-settings", siteId: "x" }),
      refreshUsage()
    ]);
    quiet.checked = site.hideDistractingElements;
    free.checked = site.bypassFollowingFeed;
    setTheme(config.themeMode);
    settings.disabled = false;
    report("Preferences and counts stay in this browser.");
  } catch (error) {
    failed(error);
    retry.hidden = false;
  }
}

function edit(): void {
  revision += 1;
  renderDraft();
}

limited.addEventListener("change", edit);
limit.addEventListener("input", edit);
cancel.addEventListener("click", () => {
  revertDraft();
  (limited.checked ? limit : limited).focus();
});
find("#daily").addEventListener("submit", async event => {
  event.preventDefault();
  if (apply.disabled) return;
  const submitted = revision;
  applying = true;
  renderDraft();
  try {
    const result = await request<DailyLimitsConfig>({
      type: "focusdeck:set-global-limit", previous: saved, maxPosts: limited.checked ? Number(limit.value) : 0
    });
    saved = result.global.maxPosts;
    renderUsage();
    if (submitted === revision) {
      revertDraft();
      (limited.checked ? limit : limited).focus({ preventScroll: true });
    }
    report(submitted === revision ? "Daily limit saved." : "Previous limit saved. Apply your new edit when ready.");
  } catch (error) {
    await refreshUsage().catch(() => undefined);
    failed(error);
  } finally {
    applying = false;
    renderDraft();
  }
});

for (const input of [quiet, free]) {
  input.addEventListener("change", async () => {
    input.disabled = true;
    try {
      await request({ type: "focusdeck:set-site-settings", siteId: "x", payload: { [input.id]: input.checked } });
      report("Preference saved.");
    } catch (error) {
      input.checked = !input.checked;
      failed(error);
    } finally {
      input.disabled = false;
    }
  });
}

let themeRevision = 0;
for (const input of themes) {
  input.addEventListener("change", async () => {
    const change = ++themeRevision;
    const themeMode = input.value as ThemeMode;
    setTheme(themeMode);
    try {
      await request({ type: "focusdeck:set-config", payload: { themeMode } });
      if (themeRevision === change) report("Appearance saved.");
    } catch (error) {
      const previous = await request<SessionConfig>({ type: "focusdeck:get-config" }).catch(() => null);
      if (themeRevision === change) {
        if (previous) setTheme(previous.themeMode);
        failed(error);
      }
    }
  });
}

async function refreshSessions(): Promise<void> {
  const read = ++sessionRead;
  try {
    const ids = await request<string[]>({ type: "focusdeck:get-closed-sessions" });
    if (read !== sessionRead) return;
    closed = ids;
    forget.disabled = !ids.length;
    find("#unfinished").textContent = ids.length ? `${ids.length} from closed tabs` : "No closed tabs to forget";
  } catch (error) {
    if (read !== sessionRead) return;
    forget.disabled = true;
    find("#unfinished").textContent = "Couldn’t check saved sessions.";
    failed(error);
  }
}

function ask(title: string, consequence: string, action: string, run: () => Promise<void>): void {
  find("#question").textContent = title;
  find("#consequence").textContent = consequence;
  confirm.textContent = action;
  confirm.onclick = async () => {
    dialog.close();
    settings.disabled = true;
    try {
      await run();
    } catch (error) {
      await refreshUsage().catch(() => undefined);
      failed(error);
    } finally {
      if (details.open) void refreshSessions();
      settings.disabled = !retry.hidden;
    }
  };
  dialog.showModal();
}

find("dialog .secondary").addEventListener("click", () => dialog.close());
details.addEventListener("toggle", () => {
  if (details.open) void refreshSessions();
});
forget.addEventListener("click", () => {
  const sessionIds = closed;
  const count = sessionIds.length;
  ask("Forget unfinished sessions?",
    `Removes ${count} saved session${count === 1 ? "" : "s"} from closed tabs. Open tabs and today’s count stay as they are.`,
    "Forget sessions", async () => {
      await request({ type: "focusdeck:forget-sessions", sessionIds });
      report("Unfinished sessions forgotten.");
    });
});
reset.addEventListener("click", () => {
  const expected = { dateKey: usage.dateKey, postsViewed: usage.global.postsViewed };
  ask("Reset today’s count?", `This changes ${expected.postsViewed} to 0 across all tabs. Finished sessions stay finished.`,
    "Reset count", async () => {
      usage = await request<DailyUsage>({ type: "focusdeck:clear-daily-usage", expected });
      renderUsage();
      renderDraft();
      report("Today’s count reset.");
    });
});
find("#resetDefaults").addEventListener("click", () => {
  ask("Restore defaults?", `Set the daily limit to ${posts(defaultLimit)}, use system appearance and turn off both feed preferences. Today’s count stays the same.`,
    "Restore defaults", async () => {
      await request({ type: "focusdeck:restore-preferences" });
      dirty = false;
      await load();
      if (retry.hidden) report("Default preferences restored.");
    });
});

retry.addEventListener("click", () => void load());
// Closing a background tab changes which sessions can be forgotten without a storage write.
browserApi.tabs.onRemoved.addListener(() => {
  if (details.open && !settings.disabled) void refreshSessions();
});
browserApi.storage.onChanged.addListener((changes, area) => {
  if (settings.disabled) return;
  if (details.open && (changes[STORAGE_KEYS.sessionLeases] || changes[STORAGE_KEYS.sessionSnapshots])) void refreshSessions();
  if (area !== "local") return;
  if (changes[STORAGE_KEYS.dailyUsage] || changes[STORAGE_KEYS.dailyLimits]) void refreshUsage().catch(failed);
  const site = (changes[STORAGE_KEYS.siteSettings]?.newValue as Record<string, SiteSettings> | undefined)?.x;
  if (site) {
    if (!quiet.disabled) quiet.checked = site.hideDistractingElements;
    if (!free.disabled) free.checked = site.bypassFollowingFeed;
  }
  const theme = (changes[STORAGE_KEYS.sessionConfig]?.newValue as SessionConfig | undefined)?.themeMode;
  if (theme) setTheme(theme);
});
function refresh(): void {
  if (settings.disabled) return;
  void refreshUsage().catch(failed);
  if (details.open) void refreshSessions();
}
window.addEventListener("focus", refresh);
window.addEventListener("beforeunload", event => {
  if (dirty) event.preventDefault();
});
function scheduleMidnight(): void {
  window.setTimeout(() => {
    refresh();
    scheduleMidnight();
  }, millisecondsUntilMidnight());
}
scheduleMidnight();
void load();
