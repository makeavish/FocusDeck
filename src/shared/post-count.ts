export function posts(count: number): string {
  return `${count} post${count === 1 ? "" : "s"}`;
}

// Keep the draft as text. In storage zero turns off the daily limit.
export function countError(draft: string, remaining: number | null = null): string {
  if (!draft.length) return "Enter a number of posts.";
  const count = Number(draft);
  if (!/^\d+$/.test(draft) || !Number.isSafeInteger(count) || count < 1) {
    return "Enter a whole number above zero.";
  }
  if (remaining !== null && count > remaining) return `Only ${posts(remaining)} left today. Choose ${remaining} or fewer.`;
  return "";
}

export function sessionPresets(remaining: number | null): number[] {
  if (remaining === null || remaining >= 30) return [10, 20, 30];
  if (remaining < 10) return [...new Set([1, Math.ceil(remaining / 2), remaining])];
  return [10, 20, 30].filter(n => n < remaining).concat(remaining);
}
