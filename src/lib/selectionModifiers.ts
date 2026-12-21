/** Selection actions read Shift state when engine pick responses arrive. */
export function trackSelectionModifiers(setShift: (value: boolean) => void) {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Shift') setShift(true)
  }
  const handleKeyUp = (event: KeyboardEvent) => {
    if (event.key === 'Shift') setShift(false)
  }
  const reset = () => setShift(false)
  const handleVisibilityChange = () => {
    if (document.hidden) reset()
  }
  window.addEventListener('keydown', handleKeyDown)
  window.addEventListener('keyup', handleKeyUp)
  window.addEventListener('blur', reset)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  return () => {
    window.removeEventListener('keydown', handleKeyDown)
    window.removeEventListener('keyup', handleKeyUp)
    window.removeEventListener('blur', reset)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    reset()
  }
}
