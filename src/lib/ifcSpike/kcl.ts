import { KclLanguage } from '@kittycad/codemirror-lang-kcl'
import type { VariableMap } from '@src/lang/wasm'
import { isItem, validateItems, type Item } from '@src/lib/ifcSpike/model'
import { requireIfc } from '@src/lib/ifcSpike/validation'

export type CommentChange = { from: number; to: number; insert: string }

function checkProperties(item: Item) {
  for (const key of Object.keys(item.properties ?? {})) {
    requireIfc(
      key !== 'EquipmentTag' && key !== 'AssemblyPath',
      'Reserved IFC property ' + key
    )
  }
}

export function readKclModel(source: string, variables: VariableMap) {
  const annotations = new Map<
    string,
    { record: Item; from: number; to: number }
  >()
  const items: Item[] = []
  KclLanguage.parser.parse(source).iterate({
    enter({ name, from, to }) {
      if (name !== 'LineComment') return
      const comment = source.slice(from, to)
      const prefix = /^\/\/[ \t]*@ifc\b[ \t]*/.exec(comment)
      if (!prefix) return
      const payload = comment.slice(prefix[0].length).trimEnd()
      const line = source.slice(0, from).split('\n').length
      let record: unknown
      try {
        record = JSON.parse(payload)
      } catch {
        requireIfc(false, 'Invalid @ifc JSON on line ' + line)
      }
      requireIfc(isItem(record), 'Invalid @ifc fields on line ' + line)
      checkProperties(record)
      const start = from + prefix[0].length
      annotations.set(record.id, {
        record,
        from: start,
        to: start + payload.length,
      })
      if (record.body !== undefined) {
        const solid = variables[record.body]
        requireIfc(
          solid?.type === 'Solid',
          'Expected a KCL solid named ' + record.body + ' on line ' + line
        )
        items.push({ ...record, body: solid.value.id })
      } else {
        items.push(record)
      }
    },
  })
  requireIfc(
    items.length,
    'Add a // @ifc comment to this KCL file to open a model tree.'
  )
  validateItems(items)
  return {
    items,
    edit(next: Item): CommentChange | undefined {
      const annotation = annotations.get(next.id)
      requireIfc(annotation, 'The selected object was removed.')
      checkProperties(next)
      validateItems(items.map((item) => (item.id === next.id ? next : item)))
      const record = {
        ...annotation.record,
        name: next.name,
        tag: next.tag,
        parent: next.parent,
        kind: next.kind,
      }
      if (Object.keys(next.properties ?? {}).length)
        record.properties = next.properties
      else delete record.properties
      const insert = JSON.stringify(record)
      if (insert !== JSON.stringify(annotation.record))
        return { from: annotation.from, to: annotation.to, insert }
    },
  }
}
