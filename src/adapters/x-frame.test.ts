// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://x.com/home" }
import { beforeEach, describe, expect, it, vi } from "vitest";
import { XAdapter, isXFeedPath } from "@/adapters/x-adapter";
import { getXMutationCards, hasXFeedMutation, isXAdUnit, X_FEED_MUTATION_ATTRIBUTES } from "@/adapters/x-dom";

// Synthetic markup in the shape of X's rebuilt web client: no data-testid hooks, one clickable frame per post.
interface PostOptions {
  status: string;
  role?: "article" | "link";
  handle?: string;
  name?: string;
  text?: string;
  /** Promoted posts have no timestamp link. */
  time?: string | null;
  adLabel?: boolean;
  /** Extra markup after the post text, such as a link card or a quoted post. */
  attachment?: string;
  bookmarked?: boolean;
  menuLabel?: string;
}

function header(handle: string, name: string, href: string, time: string | null): string {
  return `
    <div class="x-middot-group">
      <div data-anchor-to-hovered-child="">
        <a tabindex="-1" href="/${handle}"><img alt="@${handle}" src="https://pbs.twimg.com/profile_images/1/a_normal.jpg"></a>
        <span><a href="/${handle}"><div dir="auto" class="truncate">${name}</div></a></span>
        <span><a tabindex="-1" href="/${handle}"><span dir="ltr">@${handle}</span></a></span>
      </div>
      ${time ? `<span><a href="${href}">${time}</a></span>` : ""}
    </div>`;
}

function post({ status, role = "link", handle = "alice", name = "Alice", text = "Post body", time = "2h", adLabel = false, attachment = "", bookmarked = false, menuLabel = "More" }: PostOptions): string {
  const href = `/${handle}/status/${status}`;
  return `
    <div role="${role}" tabindex="0" data-href="${href}">
      <a aria-hidden="true" href="${href}" tabindex="-1"></a>
      <article>
        ${header(handle, name, href, time)}
        <div>
          ${adLabel ? `<a href="/${handle}">Ad</a>` : `<span><button aria-label="Explain this post" type="button"></button></span>`}
          <button data-slot="xds-menu-trigger" aria-haspopup="menu" aria-label="${menuLabel}" type="button"></button>
        </div>
        <div dir="auto" lang="en"><span>${text}</span></div>
        ${attachment}
        <div role="group" aria-label="1 reply, 3 likes">
          <div data-engagement-action="reply"><button aria-label="1 Replies. Reply" type="button"></button></div>
          <div data-engagement-action="retweet"><button aria-haspopup="menu" data-slot="xds-menu-trigger" aria-label="0 reposts. Repost" aria-pressed="false" type="button"></button></div>
          <div data-engagement-action="like"><button aria-label="3 Likes. Like" aria-pressed="false" type="button"></button></div>
          <div><a aria-label="10 views. View post analytics" href="${href}/analytics">10</a></div>
          <div>
            <span data-engagement-action="bookmark"><button aria-label="${bookmarked ? "Remove bookmark" : "Bookmark"}" aria-pressed="${bookmarked}" type="button"></button></span>
            <button data-engagement-action="share" aria-haspopup="menu" data-slot="xds-menu-trigger" aria-label="Share" type="button"></button>
          </div>
        </div>
      </article>
    </div>`;
}

function quote(status: string, extra = ""): string {
  const href = `/quoted/status/${status}`;
  return `
    <div data-slot="embedded-tweet-frame" role="link" tabindex="0" data-href="${href}">
      <a aria-hidden="true" href="${href}" tabindex="-1"></a>
      <article>${header("quoted", "Quoted", href, "1d")}<div dir="auto" lang="en"><span>Quoted body</span></div>${extra}</article>
    </div>`;
}

const adCard = `<a href="https://shop.example/?twclid=abc123" target="_blank"><img alt="Card image" src="https://pbs.twimg.com/media/x"></a>
  <a href="https://shop.example/?twclid=abc123" target="_blank"><div>Ad from shop.example</div></a>`;

function renderFeed(...rows: string[]): void {
  document.body.innerHTML = `
    <nav aria-label="Primary"><a href="/home">Home</a><a href="/explore">Explore</a></nav>
    <main><section><ul>${rows.map((row, index) => `<li data-index="${index}">${row}</li>`).join("")}</ul></section></main>
    <aside><form role="search"></form><section><div role="link" data-href="/trending/status/900"><article></article></div></section></aside>`;
}

function frame(status: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-href$='/status/${status}']`);
  if (!element) throw new Error(`No frame for status ${status}`);
  return element;
}

const adapter = new XAdapter();
const ids = () => adapter.getFeedItems().map((item) => item.id);

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("X post frames", () => {
  it("counts article-role posts alongside link-role posts, skipping quoted posts and ads", () => {
    renderFeed(
      post({ status: "10", role: "article", attachment: quote("11", adCard) }),
      post({ status: "12", role: "article", time: null, attachment: adCard }),
      post({ status: "13" })
    );

    const items = adapter.getFeedItems();
    expect(items.map(item => item.element)).toEqual([frame("10"), frame("13")]);
    expect(items.map(item => adapter.getProgressKey(item))).toEqual(["10", "13"]);
    expect(isXAdUnit(frame("12"))).toBe(true);
  });

  it("enumerates each top-level frame in the timeline once, in page order", () => {
    renderFeed(
      post({ status: "1" }),
      post({ status: "2", attachment: quote("20") }),
      // A conversation row holds two posts.
      `<div>${post({ status: "3" })}${post({ status: "4", handle: "bob" })}</div>`,
      "<div>Who to follow</div>"
    );

    const items = adapter.getFeedItems();
    expect(items.map((item) => item.id)).toEqual(["x-status-1", "x-status-2", "x-status-3", "x-status-4"]);
    expect(items.map((item) => item.element)).toEqual(["1", "2", "3", "4"].map(frame));
    expect(items.map((item) => adapter.getProgressKey(item))).toEqual(["1", "2", "3", "4"]);
  });

  it("takes a post's identity and permalink from its own frame, not from links inside it", () => {
    renderFeed(post({
      status: "5",
      text: `See <a href="/carol/status/77">this</a>`,
      attachment: `<a aria-label="Image" href="/alice/status/5/photo/1"><img alt="Image" src="https://pbs.twimg.com/media/y"></a>${quote("50")}`
    }));
    const [item] = adapter.getFeedItems();

    expect(item.id).toBe("x-status-5");
    expect(adapter.getPermalink(item)).toBe("https://x.com/alice/status/5");
    expect(adapter.getPostMeta(item)).toMatchObject({ id: "x-status-5", permalink: "https://x.com/alice/status/5" });
    expect(adapter.findHandleById("x-status-5")?.element).toBe(item.element);
  });

  it("gives a reused frame the identity of the post it now holds", () => {
    renderFeed(post({ status: "6" }));
    const element = frame("6");
    expect(adapter.getHandleId(element)).toBe("x-status-6");

    element.setAttribute("data-href", "/dave/status/60");
    expect(adapter.getHandleId(element)).toBe("x-status-60");
    expect(ids()).toEqual(["x-status-60"]);
  });

  it("recognizes X's History page as the bookmarks feed", () => {
    expect(isXFeedPath("/i/history")).toBe(true);
    expect(isXFeedPath("/i/bookmarks")).toBe(true);
    expect(isXFeedPath("/alice/status/1")).toBe(false);
  });

  it("stays signed in when the signed-in shell shows a login link", () => {
    renderFeed(post({ status: "7" }));
    document.body.insertAdjacentHTML("beforeend", `<a href="/i/flow/login">Add an existing account</a>`);
    expect(adapter.isFeedPage("https://x.com/home")).toBe(true);

    document.body.innerHTML = `<a href="/i/flow/login">Sign in</a>`;
    expect(adapter.isFeedPage("https://x.com/home")).toBe(false);
  });
});

describe("X promoted frames", () => {
  it("treats a post with X's ad click ID on its links as an ad", () => {
    renderFeed(post({ status: "1" }), post({ status: "2", time: null, attachment: adCard }), post({ status: "3" }));

    expect(isXAdUnit(frame("2"))).toBe(true);
    expect(adapter.isAdvertisement({ id: "x-status-2", element: frame("2") })).toBe(true);
    expect(adapter.getProgressKey({ id: "x-status-2", element: frame("2") })).toBeNull();
    expect(ids()).toEqual(["x-status-1", "x-status-3"]);
  });

  it("treats a post labelled Ad in its header as an ad", () => {
    renderFeed(post({ status: "4", time: null, adLabel: true }));
    expect(isXAdUnit(frame("4"))).toBe(true);
    expect(ids()).toEqual([]);
  });

  it("keeps organic posts that only mention ads", () => {
    renderFeed(
      post({ status: "5", handle: "ad", name: "Ad" }),
      post({ status: "6", text: `<a href="/hashtag/ad">Ad</a> <a href="https://t.co/abc" title="https://shop.example/?twclid=abc">shop.example</a>` }),
      post({ status: "7", attachment: quote("70", adCard) }),
      post({ status: "8", attachment: `<a href="/i/communities/1">Ad</a>` })
    );

    expect(["5", "6", "7", "8"].map((status) => isXAdUnit(frame(status)))).toEqual([false, false, false, false]);
    expect(ids()).toEqual(["x-status-5", "x-status-6", "x-status-7", "x-status-8"]);
  });

  it("never hides a quoted post on its own", () => {
    renderFeed(post({ status: "9", attachment: quote("90", adCard) }));
    expect(isXAdUnit(frame("90"))).toBe(false);
  });
});

describe("X frame actions", () => {
  it("saves with the post's own bookmark toggle", async () => {
    renderFeed(post({ status: "1" }));
    const toggle = frame("1").querySelector<HTMLElement>("[data-engagement-action='bookmark'] button")!;
    const click = vi.spyOn(toggle, "click");

    toggle.addEventListener("click", () => toggle.setAttribute("aria-pressed", "true"));
    expect(await adapter.bookmark({ id: "x-status-1", element: frame("1") })).toMatchObject({ ok: true, message: "Bookmarked on X." });
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("leaves an already saved post alone, whatever its label says", async () => {
    renderFeed(post({ status: "2", bookmarked: true }));
    const toggle = frame("2").querySelector<HTMLElement>("[data-engagement-action='bookmark'] button")!;
    toggle.setAttribute("aria-label", "Guardado");
    const click = vi.spyOn(toggle, "click");

    expect(await adapter.bookmark({ id: "x-status-2", element: frame("2") })).toEqual({ ok: true, message: "Already bookmarked on X." });
    expect(click).not.toHaveBeenCalled();
  });

  it("does not report a bookmark when X never confirms the click", async () => {
    vi.useFakeTimers();
    try {
      renderFeed(post({ status: "2" }));
      const result = adapter.bookmark({ id: "x-status-2", element: frame("2") });
      await vi.advanceTimersByTimeAsync(1300);
      expect(await result).toMatchObject({ ok: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it("hides a post through its header menu, not the Repost or Share menus", async () => {
    renderFeed(post({ status: "3", menuLabel: "Más" }));
    const element = frame("3");
    const clicked: string[] = [];
    const menuItem = document.createElement("div");
    menuItem.setAttribute("role", "menuitem");
    menuItem.textContent = "Not interested in this post";
    menuItem.addEventListener("click", () => clicked.push("Not interested"));
    element.querySelectorAll<HTMLElement>("button[aria-haspopup='menu']").forEach((button) => {
      button.addEventListener("click", () => {
        clicked.push(button.getAttribute("aria-label") ?? "");
        document.body.append(menuItem);
      });
    });

    const result = await adapter.notInterested({ id: "x-status-3", element });
    expect(result).toEqual({ ok: true });
    expect(clicked).toEqual(["Más", "Not interested"]);
  });
});

describe("X frame mutations", () => {
  function observe(): MutationObserver {
    const observer = new MutationObserver(() => undefined);
    observer.observe(document.documentElement, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: X_FEED_MUTATION_ATTRIBUTES
    });
    return observer;
  }

  it("reports a newly rendered row as its top-level frame only", () => {
    renderFeed(post({ status: "1" }));
    const observer = observe();
    document.querySelector("ul")!.insertAdjacentHTML("beforeend", `<li data-index="1">${post({ status: "2", attachment: quote("20") })}</li>`);
    const records = observer.takeRecords();

    expect(hasXFeedMutation(records)).toBe(true);
    expect([...getXMutationCards(records)]).toEqual([frame("2")]);
  });

  it("reports a reused frame and changes inside a quote as the outer post", () => {
    renderFeed(post({ status: "3", attachment: quote("30") }));
    const observer = observe();
    frame("3").setAttribute("data-href", "/erin/status/31");
    const reused = observer.takeRecords();
    expect(hasXFeedMutation(reused)).toBe(true);
    expect([...getXMutationCards(reused)]).toEqual([frame("31")]);

    frame("30").querySelector("div[lang] span")!.textContent = "Edited";
    const inQuote = observer.takeRecords();
    expect(hasXFeedMutation(inQuote)).toBe(true);
    expect([...getXMutationCards(inQuote)]).toEqual([frame("31")]);
  });

  it("ignores changes outside posts, tabs and the timeline", () => {
    renderFeed(post({ status: "4" }));
    const observer = observe();
    document.querySelector("nav")!.insertAdjacentHTML("beforeend", `<a href="/notifications">Notifications</a>`);
    expect(hasXFeedMutation(observer.takeRecords())).toBe(false);
  });
});
