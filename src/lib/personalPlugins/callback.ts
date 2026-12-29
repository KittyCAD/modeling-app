/**
 * Only the host can construct this wrapper. A plugin can send an object with
 * an invoke property over JSON, but it cannot give that object this prototype.
 */
export class PluginCallback {
  constructor(readonly invoke: () => Error | undefined) {}
}
