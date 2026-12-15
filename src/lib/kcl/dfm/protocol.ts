import * as S from 'effect/Schema'

export const analyzeChannel = 'plugin:dfm:analyze'
export const cancelChannel = 'plugin:dfm:cancel'
const index = S.NonNegativeInt
const pattern = S.Literal('blind', 'through')
export type Pattern = typeof pattern.Type
export const request = S.Struct({
  id: S.UUID,
  bytes: S.Uint8ArrayFromSelf,
  index,
  pattern,
})
const mesh = S.Struct({ positions: S.Array(S.Finite), indices: S.Array(index) })
const inspection = S.Struct({
  count: index,
  index,
  faces: S.Array(
    S.Struct({
      id: index,
      surface: S.String,
      mesh: S.NullOr(mesh),
      error: S.NullOr(S.String),
    })
  ),
  holes: S.Array(
    S.Struct({ id: index, termination: pattern, faces: S.Array(index) })
  ),
  failures: S.Array(
    S.Struct({ faces: S.Tuple(index, index), reason: S.String })
  ),
}).pipe(
  S.filter((value) => {
    const ids = new Set(value.faces.map((face) => face.id))
    return (
      value.index < value.count &&
      ids.size === value.faces.length &&
      ids.size > 0 &&
      value.faces.every(({ mesh, error }) =>
        mesh
          ? mesh.positions.length % 3 === 0 &&
            mesh.indices.length > 0 &&
            mesh.indices.length % 3 === 0 &&
            mesh.indices.every((i) => i < mesh.positions.length / 3)
          : !!error
      ) &&
      value.holes.every(
        (hole) => hole.faces.length > 0 && hole.faces.every((id) => ids.has(id))
      ) &&
      value.failures.every((link) => link.faces.every((id) => ids.has(id)))
    )
  })
)
export type Inspection = typeof inspection.Type
export const parseResponse = S.decodeUnknownEither(
  S.Union(
    S.Struct({
      version: S.Literal(1),
      ok: S.Literal(true),
      result: inspection,
    }),
    S.Struct({ version: S.Literal(1), ok: S.Literal(false), error: S.String })
  )
)
export type Response =
  | { ok: true; result: Inspection }
  | { ok: false; error: string }
