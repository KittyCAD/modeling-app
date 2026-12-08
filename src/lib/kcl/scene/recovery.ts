/** Transport failures carry recovery policy; native execution errors do not request retries. */
export class SceneDisconnected extends Error {
  constructor(
    message: string,
    readonly retryable = true,
    readonly details: Record<string, unknown> = {}
  ) {
    super(message)
  }
}

/** An intentionally idle local model can keep rendering while execution waits for the network. */
export class SceneExecutionDeferredOffline extends Error {
  constructor() {
    super('Model is out of date. It’ll update when you’re back online.')
  }
}
