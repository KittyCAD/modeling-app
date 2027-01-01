import JSZip from 'jszip'
import type { Revision } from '@src/lib/toolingDrawings/revision'
import type { Pair, Sources } from '@src/lib/toolingDrawings/document'

export async function bundle(revision: Revision, pair?: Pair) {
  const zip = new JSZip()
  for (const [file, source] of Object.entries(revision.sources)) {
    if (!pair || file === pair.file || file === 'turned.kcl')
      zip.file(file, source)
  }
  for (const [index, p] of revision.drawing.pairs.entries()) {
    if (!pair || pair.file === p.file)
      zip.file(
        p.file.replace(/\.kcl$/, '.glb'),
        revision.assemblies[index].file
      )
  }
  return zip.generateAsync({ type: 'blob' })
}

// Import only the sample's KCL sources into memory. The GLBs are disposable exports.
export async function readBundle(file: File, current: Sources) {
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  const files = { ...current }
  const entries = Object.keys(files).filter((name) => zip.file(name))
  const project = entries.includes('main.kcl')
  if (!project && !entries.some((name) => name !== 'turned.kcl'))
    return new Error(
      'Choose a view pair or project ZIP exported from this sheet.'
    )
  for (const name of entries) {
    let text = await zip.file(name)?.async('string')
    if (!text) return new Error('Missing KCL source for ' + name)
    if (
      name === 'turned.kcl' &&
      text.includes(
        'return { profile = profile, mark = mark[0], atStep = atStep,'
      )
    ) {
      text = text
        .replace(
          '  mark = gdt::annotation(faces = [body.sketch.tags.outside]',
          '  target = if atStep { body.sketch.tags.shoulder } else { body.sketch.tags.outside }\n  gdt::annotation(faces = [target]'
        )
        .replace(
          'return { profile = profile, mark = mark[0], atStep = atStep,',
          'return { body = body,'
        )
    }
    if (!project && name === 'turned.kcl' && text !== current[name])
      return new Error(
        'This pair uses a different turned.kcl. Import the whole project to replace the shared profile.'
      )
    // Older sample ZIPs used a helper from the original drawings branch.
    const legacy = 'layout = drawing::sheetLayout(sheet, views = ['
    files[name] =
      name === 'main.kcl'
        ? text.replace(
            legacy,
            'fn sheetLayout(@sheet, views) {\n  return { sheet = sheet, views = views }\n}\n\nlayout = sheetLayout(sheet, views = ['
          )
        : text
  }
  return files
}
