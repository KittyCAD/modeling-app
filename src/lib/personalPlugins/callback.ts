/** The host binds a guest function to its owning runtime while reading a
 * contribution. Plain JSON cannot supply an instance of this class. */
export class PluginCallback {
  constructor(readonly invoke: () => Error | undefined) {}
}
