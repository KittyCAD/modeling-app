/** A facet has a runtime identity and a typed combination rule. */
export function facet<Input, Output>(combine: (items: readonly Input[]) => Output) {
  return { key: Symbol(), combine }
}

export type Facet<Input, Output> = ReturnType<typeof facet<Input, Output>>
type AnyFacet = Facet<never, unknown>

export type Contract = Readonly<Record<string, AnyFacet>>

export function contract<const T extends Contract>(tokens: T): Readonly<T> {
  return Object.freeze({ ...tokens })
}

export function service<T>(name: string): Facet<T, T | undefined> {
  return facet((providers: readonly T[]) => {
    if (providers.length > 1) throw new Error(`Multiple providers for ${name}`)
    return providers.at(0)
  })
}

type Register = <Input>(facet: Facet<Input, unknown>, source: () => Input) => void

export interface Binding {
  register: (register: Register) => void
}

export function contribute<Input>(facet: Facet<Input, unknown>, value: NoInfer<Input>): Binding {
  return contributeFrom(facet, () => value)
}

/** Read a changing contribution when its facet is observed. */
export function contributeFrom<Input>(
  facet: Facet<Input, unknown>,
  source: () => NoInfer<Input>,
): Binding {
  return { register: (register) => register(facet, source) }
}

interface Instance<Exports> {
  readonly exports: Exports
  readonly items?: readonly Binding[]
  readonly dispose?: () => void
}

type Dependencies = Readonly<Record<string, Factory>>
type Inputs<D extends Dependencies> = {
  readonly [Key in keyof D]: D[Key] extends Factory<infer Exports> ? Exports : never
}

/** The registry owns an instance and shares its exports with declared consumers. */
export interface Factory<Exports = unknown> {
  readonly dependencies: Dependencies
  readonly create: (inputs: Readonly<Record<string, unknown>>) => Instance<Exports>
}

export function factory<const D extends Dependencies = Record<never, never>, Exports = unknown>(
  definition: {
    readonly dependencies?: D
    readonly create: (dependencies: Inputs<D>) => Instance<Exports>
  },
): Factory<Exports> {
  return {
    dependencies: definition.dependencies ?? {},
    // The registry constructs this record by key from this factory's own dependencies.
    create: (inputs) => definition.create(inputs as Inputs<D>),
  }
}

export type { Instance }
