export type LocalModelingReadiness =
  | { status: 'idle' }
  | { status: 'loading'; progress?: number }
  | { status: 'ready' }
  | { status: 'error'; reason: string }
