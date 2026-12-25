const LOOKALIKES: Record<string, string> = { '<': '＜', '>': '＞', '"': '”' };

/**
 * Pack manifests may come from other people and their text is shown as HTML.
 * Swapping the characters that open tags or close attributes keeps a JSON-only pack from running code.
 */
export function neutralizeMarkup<T>(value: T): T {
  if (typeof value === 'string') return value.replace(/[<>"]/g, (c) => LOOKALIKES[c]) as T;
  if (Array.isArray(value)) return value.map(neutralizeMarkup) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [neutralizeMarkup(k), neutralizeMarkup(v)])) as T;
  }
  return value;
}
