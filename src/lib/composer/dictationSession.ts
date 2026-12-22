/** Only one Composer can use the microphone. Navigation can discard a recording
 * before the next draft becomes visible, even if the input stays mounted. */
let active: (() => void) | undefined

export function isDictating() {
  return active !== undefined
}

export function discardDictation() {
  active?.()
}

export function claimDictation(cancel: () => void) {
  discardDictation()
  active = cancel
  return () => {
    if (active === cancel) active = undefined
  }
}
