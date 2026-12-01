export const profilePhases = [
  'wasm.return',
  'sampling.ready',
  'state.converted',
  'drain.start',
  'drain.done',
  'lint.start',
  'lint.nativeDone',
  'lint.done',
  'selection.done',
  'settings.done',
  'diagnostics.done',
  'signals.done',
  'ast.done',
  'index.done',
  'graph.done',
  'preferences.start',
  'publication.check',
  'aborted',
] as const
export type Phase = (typeof profilePhases)[number]
export interface ProfileBridge {
  start(run: string): Promise<boolean>
  point(run: string, phase: Phase, ms: number, count?: number): void
  stop(run: string): Promise<void>
}
declare global {
  interface Window {
    test062Profile?: ProfileBridge
  }
}
export const profile =
  typeof window === 'undefined' ? undefined : window.test062Profile
const active = new Map<string, number>()
export function phase(run: string | undefined, label: Phase, count?: number) {
  const start = run && active.get(run)
  if (run && typeof start === 'number')
    profile?.point(run, label, performance.now() - start, count)
}
export async function startProfile(run: string, start: number, rows: number) {
  if (profile && (await profile.start(run).catch(() => false))) {
    active.set(run, start)
    profile.point(run, 'wasm.return', 0, rows)
    phase(run, 'sampling.ready')
  }
}
export function stopProfile(run: string | undefined, label: Phase) {
  if (run && active.has(run)) {
    phase(run, label)
    active.delete(run)
    return profile?.stop(run).catch(() => undefined)
  }
}
