/**
 * Compiles a regular expression the user typed into a tool's "regex" option.
 *
 * Running the user's own pattern is the feature. It only ever runs in their own
 * browser tab, on their own input, so a slow pattern can hurt nobody else.
 * Never pass it text that isn't meant to be a pattern.
 */
export function userRegExp(pattern: string, flags?: string): RegExp {
  return new RegExp(pattern, flags); // nosemgrep: detect-non-literal-regexp
}

/** Escapes text so that it matches literally inside a regular expression. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
