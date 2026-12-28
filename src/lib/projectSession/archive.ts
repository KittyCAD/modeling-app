import { sanitizeProjectName } from '@src/lib/projectName'
import JSZip from 'jszip'

/** Both project shells use the same archive layout and filename policy. */
export async function createProjectZipFromEntries(
  title: string,
  entries: readonly { relativePath: string; data: Uint8Array }[]
) {
  const zip = new JSZip()
  const archiveRoot = sanitizeProjectName(title, 'project')
  for (const entry of entries) {
    const archivePath = `${archiveRoot}/${entry.relativePath}`
    zip.file(archivePath, entry.data, { binary: true })
  }

  return {
    contents: await zip.generateAsync({ type: 'arraybuffer' }),
    fileName: `${archiveRoot}.zip`,
  }
}
