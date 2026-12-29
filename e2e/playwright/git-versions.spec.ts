import { expect, test } from '@e2e/playwright/zoo-test'
import type { Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

async function initProject(dir: string) {
  const root = join(dir, 'bracket')
  await mkdir(root, { recursive: true })
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Zoo', '-c', 'user.email=test@example.com', ...args],
      { cwd: dir, encoding: 'utf8' }
    ).trim()
  git('init', '--quiet', '--initial-branch=main')
  return { root, git }
}

async function openHistory(page: Page) {
  const picker = page
    .getByTestId('area-kcl.modeling')
    .getByRole('combobox', { name: 'Area type' })
  await picker.fill('Version history')
  await page.getByRole('option', { name: 'Version history' }).click()
  return page.getByTestId('area-versionControl.history')
}

test(
  'Git versions keep the whole local project pinned and read-only across file changes and reload',
  { tag: '@desktop' },
  async ({ page, folderSetupFn, homePage, fileTree, editor }) => {
    let commit = ''
    const { dir } = await folderSetupFn(async (dir) => {
      const { root, git } = await initProject(dir)
      await writeFile(join(root, 'main.kcl'), 'width = 10')
      await writeFile(join(root, 'part.kcl'), 'height = 20')
      git('add', 'bracket')
      git('commit', '--no-gpg-sign', '-m', 'Original bracket')
      commit = git('rev-parse', 'HEAD')
      await writeFile(
        join(root, 'gear.step'),
        `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 1000\n`
      )
      git('add', 'bracket')
      git('commit', '--no-gpg-sign', '-m', 'Add LFS gear')
      await writeFile(join(dir, 'other.txt'), 'unrelated')
      git('add', 'other.txt')
      git('commit', '--no-gpg-sign', '-m', 'Unrelated change')
      await writeFile(join(root, 'part.kcl'), 'height = 40')
    })
    await homePage.openProject('bracket')
    const history = await openHistory(page)
    await expect(history.getByRole('link')).toHaveCount(2)
    await history.getByRole('link', { name: /Add LFS gear/ }).click()
    await expect(page.getByText(/gear\.step uses Git LFS/)).toBeVisible()
    await history.getByRole('link', { name: /Original bracket/ }).click()

    await fileTree.openPane()
    const version = page.getByTitle('Files from saved version ' + commit)
    await expect(version).toHaveText('@' + commit.slice(0, 8))
    await fileTree.selectFile('part.kcl')
    await editor.openPane()
    await expect(editor.codeContent).toContainText('height = 20')
    await expect(editor.codeContent).toHaveAttribute('contenteditable', 'false')
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    await tabs.getByRole('link', { name: 'bracket', exact: true }).click()
    await expect(version).toHaveCount(0)
    await tabs
      .getByRole('link', { name: new RegExp(commit.slice(0, 8)) })
      .click()
    await expect(editor.codeContent).toContainText('height = 20')
    await page.reload()
    await expect(version).toBeVisible()
    await expect(editor.codeContent).toContainText('height = 20')
    expect(await readFile(join(dir, 'bracket', 'part.kcl'), 'utf8')).toBe(
      'height = 40'
    )
  }
)

test(
  'Switch branch filters local branches and updates the working project and history',
  { tag: '@desktop' },
  async ({ page, folderSetupFn, homePage, cmdBar, editor }) => {
    const { dir } = await folderSetupFn(async (dir) => {
      const { root, git } = await initProject(dir)
      await writeFile(join(root, 'main.kcl'), 'width = 10')
      await writeFile(join(dir, '.gitignore'), '.zoo/\n')
      git('add', '.')
      git('commit', '--no-gpg-sign', '-m', 'Original bracket')
      git('checkout', '-qb', 'feature/wider')
      await writeFile(join(root, 'main.kcl'), 'width = 40')
      git('commit', '--no-gpg-sign', '-am', 'Widen bracket')
      git('checkout', '-q', 'main')
    })
    await homePage.openProject('bracket')
    const history = await openHistory(page)
    const branch = history.getByRole('button', { name: /Switch branch/ })
    await expect(branch).toHaveText('main')
    await branch.click()
    await expect(
      page.getByRole('option', { name: /main.*current/ })
    ).toBeVisible()
    await expect(cmdBar.selectOption({ name: 'feature/wider' })).toBeVisible()
    await cmdBar.currentArgumentInput.fill('wider')
    await expect(cmdBar.selectOption({ name: /main/ })).toHaveCount(0)
    await cmdBar.currentArgumentInput.press('Enter')
    await expect(branch).toHaveText('feature/wider')
    await expect(
      history.getByRole('link', { name: /Widen bracket/ })
    ).toBeVisible()
    await editor.openPane()
    await expect(editor.codeContent).toContainText('width = 40')
    const file = join(dir, 'bracket', 'main.kcl')
    expect(await readFile(file, 'utf8')).toBe('width = 40')
    await cmdBar.openCmdBar()
    await cmdBar.chooseCommand('Switch branch')
    await cmdBar.selectOption({ name: 'main', exact: true }).click()
    await expect(editor.codeContent).toContainText('width = 10')
    expect(await readFile(file, 'utf8')).toBe('width = 10')

    await writeFile(join(dir, 'untracked.txt'), 'outside the project')
    await cmdBar.openCmdBar()
    await cmdBar.chooseCommand('Switch branch')
    await cmdBar.selectOption({ name: 'feature/wider' }).click()
    await expect(page.getByText(/Commit or stash your changes/)).toBeVisible()
    await expect(editor.codeContent).toContainText('width = 10')
  }
)
