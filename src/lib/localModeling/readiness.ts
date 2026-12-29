import { signal } from '@preact/signals-core'

export type LocalModelingReadiness =
  | { status: 'idle' }
  | { status: 'loading'; progress?: number }
  | { status: 'ready' }
  | { status: 'error'; reason: string }

export const localModelingReadinessSignal = signal<LocalModelingReadiness>({
  status: 'idle',
})
