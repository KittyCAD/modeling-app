export async function suggestLocalModelingCommand() {
  return { status: 'unavailable', reason: 'Local suggestions are unavailable.' }
}

export function isLocalModelingCandidate(): boolean {
  return false
}
