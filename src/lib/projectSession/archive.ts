import { sanitizeProjectName } from '@src/lib/projectName'
import JSZip from 'jszip'

/** Both project shells use the same archive layout and filename policy. */
export async function createProjectZipFromEntries(
  title: string,
  entries: readonly { relativePath: string; data: Uint8Array }[]
) {
  const zip = new JSZip()
  const name = sanitizeProjectName(title, 'project')
  const { read } = new TextEncoder().encodeInto(
    name,
    new Uint8Array(255 - '.zip'.length)
  )
  const stem = name.slice(0, read).trimEnd()
  const archiveRoot =
    read < name.length && (stem === '.' || stem === '..') ? 'project' : stem
  for (const entry of entries) {
    const archivePath = `${archiveRoot}/${entry.relativePath}`
    zip.file(archivePath, entry.data, { binary: true })
  }

  return {
    contents: await zip.generateAsync({ type: 'arraybuffer' }),
    fileName: `${archiveRoot}.zip`,
  }
}
