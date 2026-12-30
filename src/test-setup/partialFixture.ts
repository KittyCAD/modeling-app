/** Check the fields supplied by a test and its immediate collaborators.
 * Stop at service boundaries so a scene stub doesn't recursively describe
 * Three.js, DOM nodes, and the entire application behind each signal. */
type FixtureFields<T, Depth extends number = 0> = T extends (
  ...args: never[]
) => unknown
  ? T
  : T extends object
    ? Depth extends 2
      ? object
      : {
          [K in keyof T]?: FixtureFields<T[K], Depth extends 0 ? 1 : 2>
        }
    : T

/** Use only for APIs that require an entire service. The test owns the
 * assumption that the consumer never reads an omitted member. */
export function partialFixture<T>(fields: FixtureFields<T>): T {
  return fields as T
}
