import type { DeckViewState } from "@/core/deck-engine";
import { posts } from "@/shared/post-count";
import { button, element, icon, iconButton, shortCount } from "./elements";
import type { OverlayCallbacks } from "./overlay";

export type Ending = "daily" | "session" | "early";

export class Reader {
  readonly root = element("section", "reader");
  private readonly status = element("div", "status");
  private readonly result = element("div", "result");
  private readonly ending = element("span");
  private readonly rail = element("div", "rail");
  private readonly more = iconButton("more", "More actions", () => this.toggleMenu(this.menu.hidden));
  private readonly open = button("Open", "post-action open", () => {
    this.dismissMenu();
    this.callbacks.onOpenPost();
  });
  private readonly feedback = button("Not interested", "post-action feedback", () => {
    this.dismissMenu();
    const target = this.view?.focusedHandle;
    if (target) this.callbacks.onAction("notInterested", target);
  });
  private readonly previous = iconButton("previous", "Previous post", () => this.callbacks.onPrevious());
  private readonly next = iconButton("next", "Next post", () => this.callbacks.onNext());
  private readonly count = element("span", "count");
  private readonly end = button("End", "end", () => this.callbacks.onEnd());
  private readonly mark = element("span", "mark");
  private readonly menu = element("div", "menu");
  private readonly allowance = element("div", "allowance");
  private readonly bookmarkLabel = element("span", "", "Bookmark on X");
  private readonly bookmark = button("", "", () => this.callbacks.onAction("bookmark"));
  private readonly retry = button("Retry", "", () => this.callbacks.onAction("bookmark"));
  private view: DeckViewState | null = null;
  private notice = "";
  private note = "";

  constructor(private readonly callbacks: OverlayCallbacks) {
    this.root.setAttribute("aria-label", "FocusDeck session");
    this.root.setAttribute("part", "reader");
    this.status.setAttribute("role", "status");
    this.result.setAttribute("aria-live", "polite");
    this.result.append(this.ending, button("Close tab", "", callbacks.onCloseTab));
    this.end.setAttribute("aria-label", "End session");
    this.previous.setAttribute("aria-keyshortcuts", "k ArrowUp");
    this.next.setAttribute("aria-keyshortcuts", "j ArrowDown");
    this.open.prepend(icon("open"));
    this.open.title = "Open in background (O)";
    this.open.setAttribute("aria-keyshortcuts", "o");
    this.feedback.prepend(icon("feedback"));
    this.feedback.title = "Not interested (X)";
    this.feedback.setAttribute("aria-keyshortcuts", "x");
    this.count.setAttribute("role", "status");
    this.count.setAttribute("aria-atomic", "true");
    this.count.tabIndex = -1;
    this.rail.append(this.more, this.open, this.previous, this.count, this.next, this.feedback, this.end, this.mark, this.menu);
    this.menu.id = "reader-actions";
    this.menu.hidden = true;
    this.menu.setAttribute("role", "group");
    this.menu.setAttribute("aria-label", "Post and session options");
    this.more.setAttribute("aria-controls", this.menu.id);
    this.more.setAttribute("aria-expanded", "false");
    const settings = button("Settings", "", callbacks.onOpenSettings);
    const hint = element("kbd", "", "S");
    hint.setAttribute("aria-hidden", "true");
    this.bookmark.setAttribute("aria-keyshortcuts", "s");
    this.bookmark.append(icon("bookmark"), this.bookmarkLabel, hint);
    settings.prepend(icon("settings"));
    this.bookmark.addEventListener("click", () => this.toggleMenu(false));
    settings.addEventListener("click", () => this.toggleMenu(false));
    this.menu.append(this.bookmark, settings, this.allowance);
    this.root.append(this.status, this.result, this.rail);
    this.root.addEventListener("keydown", event => {
      if (event.key === "Escape" && !this.menu.hidden) {
        event.preventDefault();
        event.stopPropagation();
        this.toggleMenu(false);
      }
    });
    this.root.addEventListener("focusout", event => {
      if (event.relatedTarget instanceof Node && !this.root.contains(event.relatedTarget)) this.dismissMenu();
    });
  }

  private toggleMenu(open: boolean): void {
    this.menu.hidden = !open;
    this.more.setAttribute("aria-expanded", String(open));
    if (open) {
      const handle = this.view?.focusedHandle;
      const saved = handle && this.callbacks.isBookmarked(handle);
      this.bookmark.disabled = !handle || Boolean(saved);
      this.bookmarkLabel.textContent = saved ? "Bookmarked on X" : "Bookmark on X";
      this.menu.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
    } else this.more.focus({ preventScroll: true });
  }

  dismissMenu(): void {
    if (!this.menu.hidden) {
      this.menu.hidden = true;
      this.more.setAttribute("aria-expanded", "false");
    }
  }

  get busy(): boolean {
    return !this.menu.hidden;
  }

  setAllowance(remaining: number | null): void {
    this.allowance.textContent = remaining === null ? "No daily limit" : `${posts(remaining)} left today`;
  }

  setNotice(message: string, retry = false): void {
    this.notice = message;
    this.retry.hidden = !retry;
    this.updateStatus();
  }

  private updateStatus(): void {
    const text = this.notice || this.note;
    if (this.status.textContent !== text || !this.retry.hidden) {
      this.status.replaceChildren(text);
      if (!this.retry.hidden) this.status.append(this.retry);
    }
    this.status.hidden = !text;
  }

  update(view: DeckViewState | null, finish?: Ending): void {
    const target = view?.focusedHandle;
    if (!view || this.view?.focusedHandle?.id !== target?.id || this.view?.focusedHandle?.element !== target?.element) {
      this.dismissMenu();
      this.setNotice("");
    }
    this.view = view;
    this.root.hidden = !view;
    if (!view) return;
    const seen = view.snapshot.stats.viewedCount;
    const goal = view.snapshot.config.postLimit;
    const { canPrevious, canNext } = view.navigation;
    const label = `${seen} of ${goal} seen`;
    this.note = [
      !target && !finish ? "This post is no longer loaded." : "",
      finish === "daily" ? "Resets at midnight." : ""
    ].filter(Boolean).join(" · ");
    this.updateStatus();
    if (this.root.matches(":focus-within") && (
      (finish && this.end.matches(":focus")) || (!canNext && this.next.matches(":focus")) ||
      (!canPrevious && this.previous.matches(":focus"))
    )) this.count.focus({ preventScroll: true });
    this.previous.disabled = !canPrevious;
    this.next.disabled = !canNext;
    this.open.disabled = this.feedback.disabled = !target;
    if (this.count.title !== label) {
      this.count.title = label;
      this.count.style.setProperty("--digits", String(Math.min(5, String(goal).length)));
      this.count.style.setProperty("--progress", `${Math.min(1, seen / goal) * 100}%`);
      const visible = element("span");
      visible.append(element("strong", "", shortCount(seen)), ` / ${shortCount(goal)}`);
      visible.setAttribute("aria-hidden", "true");
      this.count.replaceChildren(visible, element("span", "sr", label));
    }
    this.end.hidden = Boolean(finish);
    this.result.hidden = !finish;
    this.mark.hidden = !finish;
    if (finish) {
      const text = finish === "daily" ? "Daily limit reached" : finish === "early" ? "Session ended" : "Session complete";
      if (this.ending.textContent !== text) {
        this.ending.textContent = text;
        this.mark.replaceChildren(icon(finish === "daily" ? "lock" : "tick"));
      }
    }
  }
}
