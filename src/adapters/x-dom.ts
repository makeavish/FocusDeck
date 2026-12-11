// X's rebuilt web client (late 2026) has no data-testid hooks. Each post is a clickable frame holding its permalink.
export const X_FRAME_CARD_SELECTOR = ":is([role='article'], [role='link'])[data-href*='/status/']";
const X_LEGACY_CARD_SELECTOR = "article[data-testid='tweet'], article[role='article']";
export const X_CARD_SELECTOR = `${X_FRAME_CARD_SELECTOR}, ${X_LEGACY_CARD_SELECTOR}`;
export const X_QUOTE_SELECTOR = "[data-testid='quoteTweet'], [data-slot='embedded-tweet-frame']";
export const X_FEED_MUTATION_ATTRIBUTES = ["aria-selected", "href", "data-href", "datetime", "data-testid", "aria-label"];
const FEED_STRUCTURE_SELECTOR = `${X_CARD_SELECTOR}, [data-testid='cellInnerDiv'], [data-testid='placementTracking'], [data-testid='primaryColumn'], main, [role='tab']`;
const POST_CONTENT_SELECTOR = "[data-testid='tweetText'], [data-testid='User-Name'], [data-testid='quoteTweet']";
const AD_LABEL_PATTERN = /^(Ad|Promoted|Sponsored)$/i;

function isXAdFrame(frame: HTMLElement): boolean {
  return Array.from(frame.querySelectorAll<HTMLAnchorElement>("a[href]")).some((link) => {
    // A quoted post is a nested frame; its links say nothing about the outer post.
    if (link.closest(X_FRAME_CARD_SELECTOR) !== frame) {
      return false;
    }
    // X adds its ad click ID to a promoted post's outbound links, in every language.
    if (/[?&]twclid=/.test(link.getAttribute("href") ?? "")) {
      return true;
    }
    // X labels a promoted post beside its menu button; the same word elsewhere is ordinary content.
    return AD_LABEL_PATTERN.test(link.textContent?.trim() ?? "") &&
      Array.from(link.parentElement?.children ?? []).some((sibling) => sibling.matches("button[aria-haspopup='menu']"));
  });
}

export function isXAdUnit(root: HTMLElement): boolean {
  if (root.matches(X_FRAME_CARD_SELECTOR)) {
    // A quoted post is never a feed unit, so it is never hidden on its own.
    return !root.parentElement?.closest(X_CARD_SELECTOR) && isXAdFrame(root);
  }

  const outsideContent = (node: Element) => !node.closest(POST_CONTENT_SELECTOR) &&
    !node.closest("[data-testid='quoteTweet']") &&
    !node.closest(X_CARD_SELECTOR)?.parentElement?.closest(X_CARD_SELECTOR);
  const markers = root.querySelectorAll<HTMLElement>(
    "[data-testid='promotedIndicator'], [data-testid='promotedTweet'], [aria-label='Ad'], [aria-label='Promoted'], [aria-label='Sponsored']"
  );
  if (Array.from(markers).some(outsideContent)) {
    return true;
  }
  // X also wraps in-post video players in placementTracking; only a wrapper outside any post marks an ad unit.
  const tracking = root.closest<HTMLElement>("[data-testid='placementTracking']");
  return Boolean(tracking && !tracking.parentElement?.closest(X_CARD_SELECTOR));
}

export function hasXFeedMutation(records: MutationRecord[]): boolean {
  const touchesStructure = (node: Node) => node instanceof Element &&
    (node.matches(FEED_STRUCTURE_SELECTOR) || Boolean(node.querySelector(FEED_STRUCTURE_SELECTOR)));
  return records.some((record) => {
    const target = record.target instanceof Element ? record.target : record.target.parentElement;
    if (target?.closest(`${X_CARD_SELECTOR}, [role='tab']`)) {
      return true;
    }
    return [...record.addedNodes, ...record.removedNodes].some(touchesStructure) ||
      (record.type === "attributes" && Boolean(target?.matches(FEED_STRUCTURE_SELECTOR)));
  });
}

// Nested quote cards aren't feed items, so map each card to the outer card getFeedItems manages.
function toFeedCard(card: HTMLElement): HTMLElement | null {
  let current = card;
  let outer = current.parentElement?.closest<HTMLElement>(X_CARD_SELECTOR) ?? null;
  while (outer) {
    current = outer;
    outer = current.parentElement?.closest<HTMLElement>(X_CARD_SELECTOR) ?? null;
  }
  return current.closest(X_QUOTE_SELECTOR) ? null : current;
}

export function getXMutationCards(records: MutationRecord[]): Set<HTMLElement> {
  const cards = new Set<HTMLElement>();
  const add = (card: HTMLElement | null | undefined) => {
    const feedCard = card ? toFeedCard(card) : null;
    if (feedCard) cards.add(feedCard);
  };
  for (const record of records) {
    const target = record.target instanceof Element ? record.target : record.target.parentElement;
    add(target?.closest<HTMLElement>(X_CARD_SELECTOR));
    for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue;
      if (node.matches(X_CARD_SELECTOR)) add(node as HTMLElement);
      node.querySelectorAll<HTMLElement>(X_CARD_SELECTOR).forEach(add);
    }
  }
  return cards;
}
