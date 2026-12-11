/** Parsing stops at the first invalid field. The executor or form displays the diagnostic. */
export function requireIfc(
  condition: unknown,
  message: string
): asserts condition {
  if (!condition) {
    // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Validation also runs inside synchronous KCL annotation callbacks.
    throw new Error(message)
  }
}
