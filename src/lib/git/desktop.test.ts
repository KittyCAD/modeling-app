import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitVersions } from '@src/lib/git/desktop'
import { expect, it, onTestFinished, vi } from 'vitest'

it('offers installation instructions when Git is missing from PATH', async () => {
  const { project } = await setup()
  vi.stubEnv('PATH', project)
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  const page = await gitVersions.list(tmpdir())
  expect(page.emptyLink?.href).toMatch(
    /^https:\/\/git-scm\.com\/install\/(mac|windows|linux)$/
  )
})

async function setup() {
  const repo = await mkdtemp(join(tmpdir(), 'zoo-git-'))
  onTestFinished(() => rm(repo, { recursive: true, force: true }))
  const project = join(repo, 'my project')
  await mkdir(join(project, 'parts'), { recursive: true })
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Zoo', '-c', 'user.email=test@example.com', ...args],
      { cwd: repo, encoding: 'utf8' }
    ).trim()
  return { repo, project, git }
}

it('distinguishes a missing repository from a broken one', async () => {
  const { repo, project, git } = await setup()
  const outside = await gitVersions.list(project)
  expect(outside.items).toEqual([])
  expect(outside.emptyLink).toBeUndefined()
  expect(outside.branchLabel).toBeUndefined()
  git('init', '--quiet')
  await writeFile(join(repo, '.git', 'config'), '[broken\n')
  await expect(gitVersions.list(project)).rejects.toMatchObject({ code: 128 })
})

it('reads only committed regular files under the project, including binary blobs', async () => {
  const { repo, project, git } = await setup()
  git('init', '--quiet', '--initial-branch=parts/bracket')
  expect(await gitVersions.list(project)).toMatchObject({
    items: [],
    branchLabel: 'parts/bracket',
  })

  const data = new Uint8Array([0, 10, 255, 13, 0])
  await writeFile(join(project, 'parts', 'gear.bin'), data)
  await writeFile(join(repo, 'outside'), 'other project')
  git('add', '.')
  // A symlink in the index needs no OS permission to create a link on disk.
  git(
    'update-index',
    '--add',
    '--cacheinfo',
    '120000',
    git('rev-parse', ':outside'),
    'my project/link'
  )
  // The subject contains simple-git's default field and record separators.
  const title = 'Add gear ò òòòòòò test'
  git('commit', '--no-gpg-sign', '-m', title)
  git('config', 'i18n.logOutputEncoding', 'UTF-16LE')
  const { items, branchLabel } = await gitVersions.list(project)
  expect(branchLabel).toBe('parts/bracket')
  expect(items).toMatchObject([{ title, current: true }])
  expect(await gitVersions.read(project, items[0].id)).toEqual([
    { relativePath: 'parts/gear.bin', data },
  ])
  await expect(gitVersions.read(project, 'HEAD')).rejects.toThrow(
    'full Git commit ID'
  )
  await expect(
    gitVersions.read(project, git('rev-parse', 'HEAD^{tree}'))
  ).rejects.toThrow()
  git('checkout', '--quiet', '--detach')
  expect(await gitVersions.list(project)).toMatchObject({
    branchLabel: 'Detached HEAD',
    items,
  })
})

it('only switches to local branches containing the project in a clean working tree', async () => {
  const { repo, project, git } = await setup()
  git('init', '--quiet', '--initial-branch=main')
  await writeFile(join(repo, 'outside'), 'one')
  git('add', '.')
  git('commit', '--no-gpg-sign', '-m', 'Before project')
  git('branch', 'empty')
  await writeFile(join(project, 'main.kcl'), 'length = 10')
  git('add', '.')
  git('commit', '--no-gpg-sign', '-m', 'Add project')
  git('branch', 'parts/wide')
  const { root, names } = await gitVersions.branches(project)
  expect(names).toContain('parts/wide')
  const change = (name: string) => gitVersions.switchBranch(project, root, name)
  await expect(change('HEAD')).rejects.toThrow('local branch')
  await expect(change('empty')).rejects.toThrow('does not exist')
  await writeFile(join(repo, 'outside'), 'edited')
  await expect(change('parts/wide')).rejects.toThrow('Commit or stash')
  expect(git('branch', '--show-current')).toBe('main')
})
