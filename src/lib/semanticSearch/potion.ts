import type { Documents } from '@src/lib/semanticSearch/registry/contract'

const width = 64
export function unpack(encoded: string) {
  const data = atob(encoded)
  const bytes = Uint8Array.from(data, (c) => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const weights = new Float32Array((bytes.length / 68) * width)
  for (let offset = 0; offset < bytes.length; offset += 68) {
    const scale = view.getFloat32(offset, true)
    for (let i = 0; i < width; i++)
      weights[(offset / 68) * width + i] = scale * view.getInt8(offset + 4 + i)
  }
  return weights
}

// Potion uses uncased WordPiece without CLS/SEP. Discard the entire word
// if any suffix is unknown, just as the tokenizer would emit [UNK].
function pieces(word: string, vocab: Map<string, number>) {
  if (word.length > 100) return []
  const ids: number[] = []
  let from = 0
  while (from < word.length) {
    let end = word.length
    while (end > from) {
      const id = vocab.get((from ? '##' : '') + word.slice(from, end))
      if (id !== undefined) {
        ids.push(id)
        break
      }
      end--
    }
    if (end === from) return []
    from = end
  }
  return ids
}

export function potion(vocabulary: string, weights: Float32Array) {
  const vocab = new Map(vocabulary.split('\n').map((word, i) => [word, i]))
  function embed(text: string) {
    const vector = new Float32Array(width)
    const words =
      text
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{Mn}/gu, '')
        .match(/[\p{L}\p{N}]+|\p{P}/gu) ?? []
    for (const word of words) {
      for (const id of pieces(word, vocab)) {
        for (let i = 0; i < width; i++) vector[i] += weights[id * width + i]
      }
    }
    // Normalizing the sum is equivalent to normalizing the mean.
    const norm = Math.hypot(...vector) || 1
    return vector.map((component) => component / norm)
  }
  const cache = new Map<string, Float32Array>()
  function similarity(query: Float32Array, text: string) {
    let vector = cache.get(text)
    if (!vector) {
      vector = embed(text)
      if (cache.size >= 2048) cache.clear()
      cache.set(text, vector)
    }
    let score = 0
    for (let i = 0; i < width; i++) score += query[i] * vector[i]
    return score
  }
  return (text: string, docs: Documents) => {
    const query = embed(text)
    return docs.map((doc) =>
      doc.reduce((max, value) => Math.max(max, similarity(query, value)), 0)
    )
  }
}
