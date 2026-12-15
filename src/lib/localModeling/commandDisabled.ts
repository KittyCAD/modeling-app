export async function suggestLocalModelingCommand() {
  return { status: 'unavailable', reason: 'Local suggestions are unavailable.' }
}

export async function preloadLocalModelingCommand(): Promise<void> {}

export function isLocalModelingCandidate(): boolean {
  return false
}
