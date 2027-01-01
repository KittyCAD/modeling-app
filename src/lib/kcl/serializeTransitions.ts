/**
 * A subscriber can cancel a plane pick as soon as it sees the picker open.
 * Finish opening the picker before handling that cancel, or the rest of
 * the opening code could turn the planes back on.
 *
 * This orders synchronous calls. Each session handles its own async replies.
 */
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
