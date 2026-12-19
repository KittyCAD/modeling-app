import encoded from '@src/lib/semanticSearch/model/potion.b64?raw'
import vocabulary from '@src/lib/semanticSearch/model/vocab.txt?raw'
import { potion, unpack } from '@src/lib/semanticSearch/potion'
import type { Documents } from '@src/lib/semanticSearch/registry/contract'

const score = potion(vocabulary, unpack(encoded))
self.onmessage = ({
  data,
}: MessageEvent<{ id: number; query: string; documents: Documents }>) => {
  self.postMessage({ id: data.id, scores: score(data.query, data.documents) })
}
