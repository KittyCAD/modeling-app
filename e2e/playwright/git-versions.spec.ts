import { expect, test } from '@e2e/playwright/zoo-test'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

test(
  'Git versions keep the whole local project pinned and read-only across file changes and reload',
  { tag: '@desktop' },
  async ({ page, folderSetupFn, homePage, fileTree, editor }) => {
    let commit = ''
    const { dir } = await folderSetupFn(async (dir) => {
      const root = join(dir, 'bracket')
      await mkdir(root, { recursive: true })
      const git = (...args: string[]) =>
        execFileSync(
          'git',
          ['-c', 'user.name=Zoo', '-c', 'user.email=test@example.com', ...args],
          { cwd: dir, encoding: 'utf8' }
        ).trim()
      git('init', '--quiet')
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
    const picker = page
      .getByTestId('area-kcl.modeling')
      .getByRole('combobox', { name: 'Area type' })
    await picker.fill('Version history')
    await page.getByRole('option', { name: 'Version history' }).click()
    const history = page.getByTestId('area-versionControl.history')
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
