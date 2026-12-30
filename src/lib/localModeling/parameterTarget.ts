const minimumSimilarity = 0.75
const minimumLead = 0.08
const maximumCandidates = 64

function readableName(name: string): string {
  return name
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
}

export async function resolveNumericParameterTarget(
  requestedName: string,
  expression: string,
  parameterNames: readonly string[],
  signal?: AbortSignal
): Promise<string | undefined> {
  const names = [...new Set(parameterNames)]
  const exact = names.filter(
    (name) => name.toLowerCase() === requestedName.toLowerCase()
  )
  if (exact.length === 1) return exact[0]
  if (exact.length > 1 || !names.length || names.length > maximumCandidates)
    return undefined

  const { loadMiniLM } = await import('@src/lib/localModeling/minilmModel')
  const model = await loadMiniLM()
  signal?.throwIfAborted()
  const sentences = [requestedName, ...names].map(
    (name) => `Change ${readableName(name)} to ${expression}`
  )
  const vectors = await model.embed(sentences)
  signal?.throwIfAborted()
  const dimensions = vectors.length / sentences.length
  if (!Number.isInteger(dimensions) || dimensions === 0) return undefined

  const scores = names.map((name, index) => {
    let similarity = 0
    for (let offset = 0; offset < dimensions; offset++) {
      similarity += vectors[offset] * vectors[(index + 1) * dimensions + offset]
    }
    return { name, similarity }
  })
  scores.sort((left, right) => right.similarity - left.similarity)
  const best = scores[0]
  const next = scores[1]
  if (
    !Number.isFinite(best.similarity) ||
    best.similarity < minimumSimilarity ||
    (next &&
      (!Number.isFinite(next.similarity) ||
        best.similarity - next.similarity < minimumLead))
  )
    return undefined
  return best.name
}
