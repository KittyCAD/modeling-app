/** A tool or signal subscriber can synchronously request another change.
 * Finish publishing the current change before running any nested requests. */
export function serializeTransitions() {
  const pending: Array<() => void> = []
  return (transition: () => void) => {
    pending.push(transition)
    if (pending.length > 1) return
    try {
      for (const apply of pending) apply()
    } finally {
      pending.length = 0
    }
  }
}
