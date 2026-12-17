import { countError, posts, sessionPresets } from "@/shared/post-count";
import type { SessionSnapshot } from "@/types/session";
import { button, element, icon, iconButton, shortCount } from "./elements";
import type { OverlayCallbacks } from "./overlay";

export type Recovery = {
  kind: "resume" | "missing" | "pending" | "retry";
  snapshot: SessionSnapshot;
};

export class Chooser {
  readonly root = element("section", "chooser");
  private readonly artwork = element("div", "deck");
  private readonly title = element("h2");
  private readonly description = element("p", "description");
  private readonly choices = element("div", "choices");
  private readonly custom = button("Custom", "choice custom", () => this.editCount());
  private readonly input = element("input", "choice");
  private readonly note = element("p", "note");
  private readonly alert = element("p", "error");
  private readonly primary = button("", "primary", () => this.submit());
  private readonly secondary = button("", "secondary", () => {
    if (this.locked) this.callbacks.onOpenSettings();
    else this.callbacks.onDiscard();
  });
  private remaining: number | null = null;
  private draft = "10";
  private editing = false;
  private waiting = false;
  private failure = "";
  private notice = "";
  private recovery: Recovery | null = null;
  private locked = false;
  private today: number | null = null;

  constructor(private readonly callbacks: OverlayCallbacks) {
    const header = element("header");
    const brand = element("strong", "brand", "FocusDeck");
    header.append(brand, iconButton("settings", "Settings", callbacks.onOpenSettings));
    const body = element("div", "question");
    this.root.setAttribute("aria-labelledby", "question");
    this.artwork.setAttribute("aria-hidden", "true");
    this.title.id = "question";
    this.note.id = "count-note";
    this.note.setAttribute("role", "status");
    this.alert.setAttribute("role", "alert");
    this.choices.setAttribute("role", "group");
    this.choices.setAttribute("aria-label", "Posts this session");
    this.input.inputMode = "numeric";
    this.input.autocomplete = "off";
    this.input.placeholder = "Posts";
    this.input.setAttribute("aria-label", "Custom post count");
    this.input.setAttribute("aria-describedby", this.note.id);
    this.input.addEventListener("input", () => {
      if (this.input.value !== this.draft) this.failure = "";
      this.draft = this.input.value;
      this.render();
    });
    this.input.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.isComposing && !event.repeat) {
        event.preventDefault();
        this.primary.click();
      }
    });
    body.append(this.artwork, this.title, this.description, this.choices, this.alert, this.primary, this.secondary, this.note);
    this.root.append(header, body);
    this.updatePresets();
  }

  setRemaining(remaining: number | null): void {
    if (this.remaining === remaining) return;
    this.remaining = remaining;
    this.updatePresets();
  }

  private updatePresets(): void {
    const presets = sessionPresets(this.remaining);
    if (this.remaining === 1 || (!this.editing && !presets.includes(Number(this.draft)))) {
      this.draft = String(presets[0]);
      this.editing = false;
    }
    const options = presets.map(count => button(String(count), "choice", () => {
      this.editing = false;
      this.draft = String(count);
      this.failure = "";
      this.render();
    }));
    // Keep the input mounted, including its selection, when another tab changes today's allowance.
    for (const preset of this.choices.querySelectorAll("button:not(.custom)")) preset.remove();
    if (!this.custom.parentElement) this.choices.append(this.custom, this.input);
    this.choices.prepend(...options);
    this.choices.style.setProperty("--presets", String(options.length));
    this.render();
  }

  private editCount(): void {
    this.editing = true;
    this.failure = "";
    this.input.value = this.draft;
    this.render();
    this.input.focus();
    this.input.select();
  }

  show(locked: boolean, today: number | null, recovery: Recovery | null): void {
    if (this.locked !== locked || this.recovery?.kind !== recovery?.kind) {
      this.failure = this.notice = "";
      this.waiting = false;
    }
    this.locked = locked;
    this.today = today;
    this.recovery = recovery;
    this.render();
  }

  setWaiting(waiting: boolean, failure?: string): void {
    this.waiting = waiting;
    if (waiting || failure !== undefined) this.failure = failure ?? "";
    this.render();
  }

  setNotice(message: string): void {
    this.notice = message;
    this.render();
  }

  private submit(): void {
    if (this.waiting) return;
    if (this.locked) this.callbacks.onCloseTab();
    else if (this.recovery) this.callbacks.onResume();
    else if (!countError(this.draft, this.remaining)) this.callbacks.onStartSession({ postLimit: Number(this.draft) });
  }

  private drawDeck(count: number | null): void {
    const label = this.locked ? "locked" : count === null ? "…" : shortCount(count);
    if (this.artwork.dataset.label === label) return;
    this.artwork.dataset.label = label;
    const fan = this.locked ? 1 : Math.min(5, Math.ceil(Math.log2(count || 1)));
    const backs = Array.from({ length: fan }, () => element("span", "back"));
    const face = element("span", "face");
    if (this.locked) face.append(icon("lock"));
    else {
      face.textContent = label;
      face.style.setProperty("--digits", String(Math.max(2, label.length)));
    }
    this.artwork.replaceChildren(...backs.reverse(), face);
  }

  private render(): void {
    const choosing = !this.locked && !this.recovery;
    const error = choosing ? countError(this.draft, this.remaining) : "";
    let count = error ? null : Number(this.draft);
    let title = this.remaining === 1 ? "One post left today" : "How many posts?";
    let primary = count ? `Read ${posts(count)}` : "Read posts";
    let secondary = "";
    let description = "";
    if (this.locked) {
      count = null;
      title = "Daily limit reached";
      description = (this.today === null ? "" : `${posts(this.today)} seen today. `) + "Your limit resets at midnight.";
      primary = "Close tab";
      secondary = "Open settings";
    } else if (this.recovery) {
      const { kind, snapshot } = this.recovery;
      const seen = snapshot.stats.viewedCount;
      count = snapshot.config.postLimit - seen;
      title = "Continue your session?";
      description = `${seen} of ${snapshot.config.postLimit} seen. ${posts(count)} left.`;
      primary = "Resume session";
      secondary = "End session";
      if (kind === "missing") {
        title = "Can’t find your last post";
        description = `${seen} of ${snapshot.config.postLimit} seen. Showing the next post will count as a view.`;
        primary = "Show next post";
      } else if (kind === "pending") {
        title = "Waiting for your post";
        description = "This post has already been counted. Trying again won’t count it twice.";
        primary = "Retry";
        secondary = "";
      } else if (kind === "retry") {
        title = "Session paused";
        description = "Couldn’t restore this session. Try again or reload this tab.";
        primary = "Retry";
      }
    }
    this.drawDeck(count);
    this.title.textContent = title;
    this.description.textContent = description;
    this.description.hidden = !description;
    this.choices.hidden = !choosing || this.remaining === 1;
    this.input.hidden = !this.editing;
    this.input.readOnly = this.waiting;
    this.input.setAttribute("aria-invalid", String(Boolean(error)));
    this.custom.hidden = this.editing;
    for (const preset of this.choices.querySelectorAll("button")) {
      preset.disabled = this.waiting;
      if (preset !== this.custom) preset.setAttribute("aria-pressed", String(!this.editing && preset.textContent === this.draft));
    }
    this.primary.textContent = this.waiting ? "Waiting for X…" : this.failure && !this.locked ? "Retry" : primary;
    this.primary.disabled = Boolean(error) || this.waiting;
    this.secondary.textContent = secondary;
    this.secondary.hidden = !secondary;
    this.secondary.disabled = this.waiting;
    this.alert.textContent = this.failure;
    this.alert.hidden = !this.failure;
    this.note.hidden = !choosing && !this.notice;
    this.note.classList.toggle("invalid", Boolean(error));
    this.note.textContent = error || this.notice || (this.remaining === 1 ? "Resets at midnight" :
      this.remaining === null ? "No daily limit" : `${posts(this.remaining)} left today`);
  }
}
