import { signal } from '@preact/signals-core'

export type LocalKclReadiness =
  | { status: 'idle' }
  | { status: 'loading'; progress?: number }
  | { status: 'ready' }
  | { status: 'error'; reason: string }

export const localKclReadinessSignal = signal<LocalKclReadiness>({
  status: 'idle',
})
