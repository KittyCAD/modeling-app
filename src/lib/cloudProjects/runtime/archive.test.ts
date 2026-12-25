import { expect, it } from 'vitest'
import {
  importedProjectArchive,
  getProjectArchiveEntrypointPath,
} from '@src/lib/cloudProjects/runtime/archive'
import { getProjectDefaultFileFromProjectTomlContents } from '@src/lib/projectTomlMetadata'

it.each([
  { entrypoint: 'projects/a/a.kcl', manifest: undefined },
  {
    entrypoint: 'projects/b/b.kcl',
    manifest: 'title = "Bracket"\ndefault_file = "projects/b/b.kcl"\n',
  },
])(
  'records the selected cloud entrypoint $entrypoint for reopening',
  ({ entrypoint, manifest }) => {
    const file = (requestedFileName: string, contents = '') => ({
      requestedFileName,
      requestedData: new TextEncoder().encode(contents),
    })
    const files = [
      file('docs/README.md'),
      file('projects/b/b.kcl'),
      file('projects/a/a.kcl'),
    ]
    if (manifest) files.push(file('project.toml', manifest))
    const archive = importedProjectArchive({
      files,
      entrypointFilePath: entrypoint,
    })
    const manifests = archive.filter(
      (file) => file.relativePath === 'project.toml'
    )
    expect(manifests).toHaveLength(1)
    const contents = new TextDecoder().decode(manifests[0].data)
    expect(getProjectDefaultFileFromProjectTomlContents(contents)).toBe(
      entrypoint
    )
    if (manifest) expect(contents).toContain('Bracket')
    expect(getProjectArchiveEntrypointPath(archive)).toBe(entrypoint)
  }
)
