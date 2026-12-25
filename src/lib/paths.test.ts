import { APP_NAME } from '@src/lib/constants'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import {
  fileNameHasExtension,
  getFilePathRelativeToProject,
  getProjectRelativeFilePath,
  parentPathRelativeToApplicationDirectory,
  parentPathRelativeToProject,
  toProjectRelativePath,
  toWebSafePath,
} from '@src/lib/paths'
import { beforeAll, describe, expect, it } from 'vitest'

beforeAll(async () => {
  await moduleFsViaModuleImport({
    type: StorageName.NodeFS,
    options: {},
  })
})

const absolutePath = (...parts: string[]) => fsZds.join(fsZds.sep, ...parts)

describe('testing getFilePathRelativeToProject', () => {
  it('should work even if the project name occurs early in the file path', () => {
    const filePath =
      '/oops/early-e-characters/hi/im/franknoirot/e/some/nested/file.kcl'
    const projectName = 'e'
    const expectedProjectRelativeFilePath = '/some/nested/file.kcl'
    expect(getFilePathRelativeToProject(filePath, projectName, '/')).toEqual(
      expectedProjectRelativeFilePath
    )
  })
})

describe('testing web-safe project paths', () => {
  it('should normalize Windows separators for display paths', () => {
    expect(toWebSafePath('parts\\generated\\nested-part.kcl', '\\')).toEqual(
      'parts/generated/nested-part.kcl'
    )
  })

  it('should return a project-relative file path', () => {
    const projectPath = absolutePath('some', 'path', 'Simple Box')
    expect(
      toProjectRelativePath(
        projectPath,
        fsZds.join(projectPath, 'parts', 'generated', 'nested-part.kcl')
      )
    ).toEqual('parts/generated/nested-part.kcl')
  })

  it('should return the app name when there is no file', () => {
    expect(getProjectRelativeFilePath()).toEqual(APP_NAME)
  })

  it('should return the file name when a relative path cannot be derived', () => {
    expect(
      getProjectRelativeFilePath(undefined, {
        name: 'nested-part.kcl',
        path: '',
        children: null,
      })
    ).toEqual('nested-part.kcl')
  })
})

describe('testing project-relative paths', () => {
  it('returns the file path relative to the project when the file is inside the project directory', () => {
    const applicationProjectDirectory = absolutePath(
      'home',
      'somebody',
      'Documents',
      'zoo-design-studio-projects'
    )
    expect(
      parentPathRelativeToProject(
        fsZds.join(applicationProjectDirectory, 'project', 'main.kcl'),
        applicationProjectDirectory
      )
    ).toEqual('main.kcl')
  })

  it('returns an empty path when the file is in a sibling directory with the same prefix', () => {
    const applicationProjectDirectory = absolutePath(
      'home',
      'somebody',
      'Documents',
      'zoo-design-studio-projects'
    )
    expect(
      parentPathRelativeToProject(
        fsZds.join(`${applicationProjectDirectory}-2`, 'project', 'main.kcl'),
        applicationProjectDirectory
      )
    ).toEqual('')
  })

  it('returns the file path relative to the application directory when contained', () => {
    const applicationProjectDirectory = absolutePath(
      'home',
      'somebody',
      'Documents',
      'zoo-design-studio-projects'
    )
    expect(
      parentPathRelativeToApplicationDirectory(
        fsZds.join(applicationProjectDirectory, 'project', 'main.kcl'),
        applicationProjectDirectory
      )
    ).toEqual(fsZds.join('project', 'main.kcl'))
  })

  it('returns an empty path relative to the application directory when the file is in a sibling prefix directory', () => {
    const applicationProjectDirectory = absolutePath(
      'home',
      'somebody',
      'Documents',
      'zoo-design-studio-projects'
    )
    expect(
      parentPathRelativeToApplicationDirectory(
        fsZds.join(`${applicationProjectDirectory}-2`, 'project', 'main.kcl'),
        applicationProjectDirectory
      )
    ).toEqual('')
  })
})

describe('testing fileNameHasExtension', () => {
  it('returns true when a real extension is present', () => {
    expect(fileNameHasExtension('notes.txt')).toBe(true)
    expect(fileNameHasExtension('readme.md')).toBe(true)
    expect(fileNameHasExtension('part.kcl')).toBe(true)
    expect(fileNameHasExtension('archive.tar.gz')).toBe(true)
    expect(fileNameHasExtension('data.JSON')).toBe(true)
  })

  it('returns false for names without an extension', () => {
    expect(fileNameHasExtension('bracket')).toBe(false)
    expect(fileNameHasExtension('my-part')).toBe(false)
  })

  it('treats a leading dot (dotfile) and a trailing dot as no extension', () => {
    expect(fileNameHasExtension('.gitignore')).toBe(false)
    expect(fileNameHasExtension('bracket.')).toBe(false)
    expect(fileNameHasExtension('')).toBe(false)
  })
})
