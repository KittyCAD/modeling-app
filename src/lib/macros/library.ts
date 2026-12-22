import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { reportRejection } from '@src/lib/trap'
import * as Schema from 'effect/Schema'
import { signal } from '@preact/signals-core'
import type { ResourceDirectory } from '@src/lib/resources/directory'
import { type ResourceName, isResourceName } from '@src/lib/resources/directory'

export const namespace = 'commands.macros'
export function filename(name: string) {
  const slug = name.trim().toLowerCase().replace(/ +/g, '-')
  const file = slug + '.json'
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(slug) && isResourceName(file)
    ? file
    : undefined
}

/** A macro records references, never actors, arbitrary expressions or a user's prompt. */
const document = Schema.Struct({
  version: Schema.Literal(1),
  name: Schema.NonEmptyTrimmedString,
  steps: Schema.Array(
    Schema.Struct({
      id: Schema.NonEmptyTrimmedString,
      argument: Schema.optional(
        Schema.Struct({
          key: Schema.NonEmptyTrimmedString,
          value: Schema.String.pipe(
            Schema.pattern(/^[+-]?(?:\d*\.)?\d+(?:mm|cm|in|ft|m|deg|°)$/i)
          ),
        })
      ),
    })
  ).pipe(Schema.minItems(2), Schema.maxItems(5)),
})
export type Macro = typeof document.Type
const json = Schema.parseJson(document)
const parse = Schema.decodeUnknownOption(json)
const encode = Schema.encode(json)

/** Invalid or future files stay untouched and don't hide other macros. */
function loadMacros(directory: ResourceDirectory) {
  return Effect.gen(function* () {
    const files = yield* Effect.tryPromise(() => directory.list())
    const documents = yield* Effect.forEach(
      files.filter((file) => file.endsWith('.json')),
      (file) =>
        Effect.tryPromise(() => directory.read(file)).pipe(
          Effect.orElseSucceed(() => undefined),
          Effect.map((raw) => {
            const result = parse(raw)
            if (result._tag === 'Some' && filename(result.value.name) === file)
              return result.value
          })
        ),
      { concurrency: 4 }
    )
    return documents
      .filter((m): m is Macro => !!m)
      .sort((a, b) => a.name.localeCompare(b.name))
  })
}

function createMacro(
  directory: ResourceDirectory,
  macro: Macro,
  file: ResourceName
) {
  return Effect.gen(function* () {
    const text = yield* encode(macro).pipe(
      Effect.mapError(
        () => new Error('Invalid macro. Check the commands and arguments.')
      )
    )
    const created = yield* Effect.tryPromise({
      try: () => directory.create(file, text),
      catch: (cause) =>
        new Error('Could not write the macro to personal storage.', { cause }),
    })
    if (!created)
      return yield* Effect.fail(
        new Error('A file with this name already exists.')
      )
  })
}

export function macroLibrary(directory: ResourceDirectory) {
  const items = signal<readonly Macro[]>([])
  let live = true
  let pending: AbortController | undefined
  async function refresh() {
    if (!live) return
    pending?.abort()
    const controller = new AbortController()
    pending = controller
    const result = await Effect.runPromiseExit(loadMacros(directory), {
      signal: controller.signal,
    })
    if (controller.signal.aborted) return
    pending = undefined
    if (Exit.isSuccess(result)) items.value = result.value
    else reportRejection(result.cause)
  }
  function validate(name: string) {
    const file = filename(name)
    if (!file)
      return 'Use up to 64 letters, numbers, spaces, underscores or hyphens. Start with a letter or number.'
    if (items.peek().some((m) => filename(m.name) === file))
      return 'Choose a different name. This macro already exists.'
    return true
  }
  return {
    items,
    refresh,
    validate,
    dispose() {
      live = false
      pending?.abort()
      items.value = []
    },
    async save(macro: Macro) {
      const file = filename(macro.name)
      if (!live || !file)
        return new Error(
          'Cannot save this macro. Reopen Composer and try again.'
        )
      // Once creation starts it belongs to the captured directory. A later
      // refresh can be interrupted without reporting the write as a failure.
      const result = await Effect.runPromise(
        Effect.either(createMacro(directory, macro, file))
      )
      if (result._tag === 'Left') return result.left
      if (!live) return
      items.value = [
        ...items.peek().filter((m) => filename(m.name) !== file),
        macro,
      ]
      void refresh().catch(reportRejection)
    },
  }
}
