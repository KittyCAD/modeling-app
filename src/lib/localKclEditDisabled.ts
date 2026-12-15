export async function preloadLocalKclModel(): Promise<void> {}

export async function suggestLocalKclEdit() {
  return { status: 'unavailable', reason: 'Local KCL edits are unavailable.' }
}
