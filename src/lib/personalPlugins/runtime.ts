import {
  registerServices,
  type Broker,
  type Handlers,
} from '@src/lib/personalPlugins/broker'

import { signal, type ReadonlySignal } from '@preact/signals-core'
import type {
  PluginAccess,
  PluginPermission,
} from '@src/lib/personalPlugins/permissions'
import type { ContributionVersions } from '@zoo/zds-plugin'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSHandle,
} from 'quickjs-emscripten-core'
import { isErr } from '@src/lib/trap'
import {
  readPluginSetting,
  type ReadPluginSetting,
} from '@src/lib/personalPlugins/settings/schema'

/**
 * Only the host can construct this wrapper. A plugin can send an object with
 * an invoke property over JSON, but it cannot give that object this prototype.
 */
export class PluginCallback {
  constructor(
    readonly invoke: () => Error | undefined,
    readonly observedPermissions: ReadonlySignal<
      readonly PluginPermission[] | undefined
    >,
    readonly request: (
      input: Record<string, unknown>
    ) => { value: unknown } | Error
  ) {}
}

// Pin each public shorthand to its API v1 contract before storing the message.
type Contract = {
  [K in keyof ContributionVersions]: `${K}@${ContributionVersions[K]}`
} & { service: 'service@1' }
const contracts = {
  service: 'service@1',
  command: 'command@1',
  settings: 'settings@1',
  executor: 'executor@1',
  editorView: 'editorView@1',
} satisfies Contract
function isContributionKind(kind: string): kind is keyof Contract {
  return Object.hasOwn(contracts, kind)
}

/** The host knows how to route this message. Each adapter still has to parse its definition. */
export interface GuestContribution {
  contract: Contract[keyof Contract]
  definition: unknown
}

// The sandbox checks effective access even when exercised without the
// installation manager. Sessions accept fully approved builds only.
export interface PluginRuntime {
  readonly source: PluginAccess['source']
  readonly pluginName: string
  services?: Handlers
  readonly allows: PluginAccess['allows']
  contributions: readonly GuestContribution[]
  dispose: () => void
}

// This string runs inside QuickJS before the plugin module. The closure keeps
// the host functions and callback table private. The plugin gets the frozen
// zds object and can call its methods with arbitrary JavaScript values.
const bootstrap = `
((publish, notify, readSetting, dispatch) => {
  const stringify = JSON.stringify;
  const callbacks = Object.create(null);
  let callbackCount = 0;
  let activating = true;
  const zds = Object.freeze({
    contribute(kind, value) {
      if (!activating) throw new Error('Contribute only during activation');
      // Only this serializer can issue a marker. Check the containing object's
      // identity because a plugin can guess the index of another handler.
      let marker;
      const message = stringify({ __proto__: null, kind, definition: value }, function (key, item) {
        if (key === '$zdsCallback' && this !== marker)
          throw new Error('Reserved plugin callback field');
        if (typeof item !== 'function') return item;
        if (callbackCount >= 128) throw new Error('Callback limit exceeded');
        const index = callbackCount++;
        callbacks[index] = item;
        marker = { __proto__: null, $zdsCallback: index };
        return marker;
      });
      const error = publish(message);
      if (error) throw new Error(error);
    },
    services: () => Object.freeze({
      provide(id, methods) { zds.contribute('service', {id, methods}); },
      call(id, method, input) {
        const reply = JSON.parse(dispatch(JSON.stringify({id,method,input})));
        if (reply.error) throw new Error(reply.error);
        return reply.value;
      }
    }),
    settings: Object.freeze(Object.fromEntries(['string', 'boolean', 'number'].map(type => [
      'get' + type[0].toUpperCase() + type.slice(1),
      key => {
        const result = JSON.parse(readSetting(key));
        if (result.error) throw new Error(result.error);
        if (typeof result.value !== type) throw new Error('Setting has a different type: ' + key);
        return result.value;
      }
    ]))),
    ui: Object.freeze({ notify(message) {
      const error = notify(message);
      if (error) throw new Error(error);
    } }),
  });
  const exports = {};
  const module = { exports };
  const ownProperty = Object.getOwnPropertyDescriptor;
  const hasOwn = Object.hasOwn;
  const apply = Reflect.apply;
  function ownValue(object, name) {
    const descriptor = ownProperty(object, name);
    return descriptor && hasOwn(descriptor, 'value') ? descriptor.value : undefined;
  }
  return {
    activate(code) {
      const entry = new Function('exports', 'module', code);
      entry(exports, module);
      const plugin = ownValue(module.exports, 'default');
      if (!plugin || typeof plugin !== 'object') throw new Error('Export a default plugin object');
      const activate = ownValue(plugin, 'activate');
      if (typeof activate !== 'function') throw new Error('The plugin must define an activate function');
      const result = apply(activate, plugin, [zds]);
      activating = false;
      if (result && typeof result.then === 'function') throw new Error('Async activation is not supported yet');
    },
    invoke(index, argument) {
      const result = argument === undefined
        ? apply(callbacks[index], undefined, [])
        : apply(callbacks[index], undefined, [JSON.parse(argument)]);
      if (result && typeof result.then === 'function') throw new Error('Async commands are not supported yet');
      if (argument === undefined) return;
      const reply = JSON.stringify(result);
      if (typeof reply !== 'string' || reply.length > 262144) throw new Error('Invalid or oversized plugin reply');
      return reply;
    }
  };
})
`

/**
 * Give each activation its own QuickJS instance. A plugin can change globals
 * and built-ins there without changing the next activation or another plugin.
 * The bootstrap captures the built-ins it relies on before running user code.
 * It reads exports through own data descriptors to avoid invoking getters or
 * accepting an activate function inherited from a modified prototype.
 */
export async function createPluginRuntime(
  plugin: PluginAccess,
  notify: (message: string) => void,
  readSetting: ReadPluginSetting = (key, contributions) =>
    readPluginSetting(contributions, key),
  broker?: Broker
): Promise<PluginRuntime | Error> {
  const { source, allows } = plugin
  let vm: QuickJSContext | undefined
  let bridge: QuickJSHandle | undefined
  let active = false
  let disposed = false
  let deadline = 0
  let notifications = 0
  let callsLeft = 0
  const contributions: GuestContribution[] = []
  let callbackPermissions: Set<PluginPermission> | undefined
  const dispose = () => {
    if (disposed) return
    disposed = true
    active = false
    bridge?.dispose()
    vm?.dispose()
  }
  try {
    const module = await newQuickJSWASMModuleFromVariant(variant)
    vm = module.newContext()
    const context = vm
    // Guest code runs on the renderer thread. Limit recursion and allocation,
    // and let QuickJS interrupt long loops. These limits apply per runtime.
    // They do not bound the work ZDS does when it receives a message.
    context.runtime.setMemoryLimit(8 * 1024 * 1024)
    context.runtime.setMaxStackSize(256 * 1024)
    context.runtime.setInterruptHandler(() => disposed || Date.now() > deadline)
    // A guest can throw an arbitrary value. Copy a string message if available
    // and release the handles here so callers never retain guest objects.
    const readResult = (result: ReturnType<QuickJSContext['evalCode']>) => {
      if (result.error) {
        const message = context.getProp(result.error, 'message')
        const error = new Error(
          context.typeof(message) === 'string'
            ? context.getString(message)
            : 'Plugin execution failed'
        )
        message.dispose()
        result.error.dispose()
        return error
      }
      result.value.dispose()
      return undefined
    }
    // Collect contributions during activation. A plugin that fails halfway
    // through must leave no commands in the palette. Limit both the number of
    // messages and their length before parsing them in ZDS.
    const publish = context.newFunction('publish', (message) => {
      if (active || contributions.length >= 32)
        return context.newString('Contribution limit exceeded')
      if (context.typeof(message) !== 'string')
        return context.newString('Expected a contribution message')
      const json = context.getString(message)
      if (json.length > 16_000)
        return context.newString('Contribution is too large')
      let value: unknown
      try {
        // The bootstrap reserves $zdsCallback for functions it stored. Bind each
        // marker here while the owning VM is known. An adapter should never have
        // to look up a number in whichever plugin happens to be running later.
        value = JSON.parse(json, (_key, item: unknown) => {
          if (
            item &&
            typeof item === 'object' &&
            '$zdsCallback' in item &&
            typeof item.$zdsCallback === 'number'
          )
            return bindCallback(item.$zdsCallback)
          return item
        })
      } catch {
        return context.newString('Invalid contribution JSON')
      }
      if (
        !value ||
        typeof value !== 'object' ||
        !('kind' in value) ||
        typeof value.kind !== 'string' ||
        !('definition' in value)
      ) {
        return context.newString('Invalid contribution')
      }
      if (!isContributionKind(value.kind))
        return context.newString('Unknown API v1 contribution')
      contributions.push({
        contract: contracts[value.kind],
        definition: value.definition,
      })
    })
    // Check at the point where ZDS would display a message. An activation can
    // register a command without permission to notify. Even approved plugins
    // must wait until activation finishes. Limit output per command invocation.
    const notifyFunction = context.newFunction('notify', (message) => {
      if (!active || disposed)
        return context.newString(
          'Notifications are available only to active commands'
        )
      callbackPermissions?.add('ui.notify')
      if (!plugin.allows('ui.notify'))
        return context.newString('Permission denied: ui.notify')
      if (context.typeof(message) !== 'string')
        return context.newString('Expected notification text')
      const text = context.getString(message)
      if (text.length > 1_000)
        return context.newString('Notification exceeds 1000 characters')
      if (++notifications > 10)
        return context.newString('Notification limit exceeded')
      try {
        notify(text)
      } catch {
        return context.newString('Notification failed')
      }
    })
    const getSetting = context.newFunction('readSetting', (key) => {
      if (disposed || context.typeof(key) !== 'string')
        return context.newString(
          JSON.stringify({ error: 'Expected a local setting key.' })
        )
      try {
        const name = context.getString(key)
        if (name.length > 64)
          return context.newString(
            JSON.stringify({ error: 'Expected a local setting key.' })
          )
        const value = readSetting(name, contributions)
        return context.newString(
          JSON.stringify(isErr(value) ? { error: value.message } : { value })
        )
      } catch {
        return context.newString(
          JSON.stringify({ error: 'Cannot read this setting.' })
        )
      }
    })
    const dispatch = context.newFunction('dispatch', (message) => {
      const fail = (error: string) =>
        context.newString(JSON.stringify({ error }))
      callbackPermissions?.add('plugin.call')
      if (
        !active ||
        disposed ||
        !broker ||
        callsLeft-- <= 0 ||
        Date.now() > deadline ||
        !allows('plugin.call')
      )
        return fail(
          'Calls require an approved installed command with calls remaining.'
        )
      try {
        if (context.typeof(message) !== 'string')
          return fail('Invalid request.')
        const json = context.getString(message)
        if (json.length > 16000) return fail('Request too large.')
        const reply = broker(JSON.parse(json), source)
        return isErr(reply)
          ? fail(reply.message)
          : context.newString(JSON.stringify(reply))
      } catch {
        return fail('Plugin call failed.')
      }
    })
    deadline = Date.now() + 100
    const makeBridge = context.evalCode(bootstrap)
    if (makeBridge.error) {
      publish.dispose()
      notifyFunction.dispose()
      dispatch.dispose()
      getSetting.dispose()
      const error = readResult(makeBridge)
      dispose()
      return error ?? new Error('Plugin bootstrap failed')
    }
    const made = context.callFunction(
      makeBridge.value,
      context.undefined,
      publish,
      notifyFunction,
      getSetting,
      dispatch
    )
    dispatch.dispose()
    makeBridge.value.dispose()
    publish.dispose()
    notifyFunction.dispose()
    getSetting.dispose()
    if (made.error) {
      const error = readResult(made)
      dispose()
      return error ?? new Error('Plugin bridge failed')
    }
    bridge = made.value
    const activate = context.getProp(bridge, 'activate')
    const code = context.newString(plugin.source.javascript)
    const activation = context.callFunction(activate, bridge, code)
    activate.dispose()
    code.dispose()
    if (activation.error) {
      const error = readResult(activation)
      dispose()
      return error ?? new Error('Plugin activation failed')
    }
    activation.value.dispose()
    const serving = source.manifest.permissions.permissions.some(
      (permission) => permission === 'plugin.serve'
    )
    const services =
      serving && allows('plugin.serve')
        ? registerServices(source.manifest, contributions)
        : undefined
    if (
      isErr(services) ||
      (!services &&
        (serving || contributions.some((c) => c.contract === 'service@1')))
    ) {
      dispose()
      return isErr(services)
        ? services
        : new Error('Answering requests requires approval.')
    }
    active = true
    return {
      source: plugin.source,
      pluginName: plugin.source.manifest.name,
      allows,
      services,
      contributions: services ? [] : contributions,
      dispose,
    }

    // A caller may still hold a command after the palette removes it. Check
    // disposal before touching any handles, even if the replacement uses the
    // same command ID and callback index.
    function bindCallback(callback: number) {
      const observed = signal<readonly PluginPermission[] | undefined>(
        undefined
      )
      const run = () => {
        callsLeft = 4
        try {
          const result = call()
          return isErr(result) ? result : undefined
        } finally {
          callsLeft = 0
        }
      }
      const request = (input: Record<string, unknown>) => {
        const argument = JSON.stringify(input)
        if (argument.length > 262144)
          return new Error('Plugin input is too large')
        const result = call(argument)
        return result ?? new Error('Expected a plugin reply')
      }
      return new PluginCallback(run, observed, request)

      function call(input?: string): { value: unknown } | Error | undefined {
        if (disposed) return new Error('Plugin instance has stopped')
        notifications = 0
        deadline = Date.now() + 100
        const fn = context.getProp(bridge!, 'invoke')
        const argument = context.newNumber(callback)
        // Publish observations after guest execution, and keep nested host calls
        // associated with the callback that made them.
        const previous = callbackPermissions
        const requested = new Set<PluginPermission>()
        callbackPermissions = requested
        const inputHandle =
          input === undefined ? undefined : context.newString(input)
        try {
          const result = context.callFunction(
            fn,
            bridge!,
            argument,
            ...(inputHandle ? [inputHandle] : [])
          )
          if (!inputHandle || result.error) return readResult(result)
          try {
            if (context.typeof(result.value) !== 'string')
              return new Error('Invalid plugin reply')
            const json = context.getString(result.value)
            if (json.length > 262144)
              return new Error('Plugin reply is too large')
            return { value: JSON.parse(json) }
          } catch {
            return new Error('Invalid plugin reply')
          } finally {
            result.value.dispose()
          }
        } finally {
          callbackPermissions = previous
          argument.dispose()
          inputHandle?.dispose()
          fn.dispose()
          const prior = observed.peek()
          if (
            !disposed &&
            (!prior || [...requested].some((p) => !prior.includes(p)))
          ) {
            observed.value = [...new Set([...(prior ?? []), ...requested])]
          }
        }
      }
    }
  } catch (cause) {
    dispose()
    return new Error(
      `Plugin runtime failed: ${isErr(cause) ? cause.message : String(cause)}`
    )
  }
}
