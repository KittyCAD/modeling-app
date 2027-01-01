import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { Editor } from '@src/lib/editors/registry/contract'
declare global {
  interface Element {
    readonly playwrightProject?: {
      session: OpenProjectSession
      saveState: () => { dirty: boolean; saving: boolean } | undefined
      pendingReads: Map<string, Promise<void>>
      editor?: Editor
    }
  }
}
import { expect, type Page } from '@playwright/test'

export function areaFileName(page: Page) {
  return page
    .locator('[data-area-instance] > header')
    .filter({ visible: true })
    .getByTestId('area-file-name')
    .first()
}

export async function expectActiveFile(page: Page, relativePath: string) {
  // A locator round trip can consume the entire assertion timeout on a busy
  // renderer. Poll the same project state in the page under one deadline.
  const match = await page.waitForFunction(
    (expected) => {
      const menus = document.querySelectorAll(
        '[data-testid="native-file-menu"]'
      )
      if (menus.length > 1) throw new Error('Multiple native file menus')
      const active = menus[0]?.playwrightProject
      const source = active?.editor?.src.peek()
      if (!source || !active) return false
      const path = window.fsZds.relative(
        active.session.project.peek().contents.path,
        source
      )
      return path.replaceAll('\\', '/') === expected
    },
    relativePath.replaceAll('\\', '/'),
    { timeout: 5000, polling: 50 }
  )
  await match.dispose()
}

export function projectHistoryButtons(page: Page) {
  const controls = page.getByTestId('app-header-undo-redo')
  return {
    undo: controls.getByRole('button', { name: 'Undo', exact: true }),
    redo: controls.getByRole('button', { name: 'Redo', exact: true }),
  }
}

export async function holdFileRead(page: Page, name: string) {
  return page
    .getByTestId('native-file-menu')
    .evaluateHandle((element, name) => {
      const { session, pendingReads } = element.playwrightProject!
      const path = window.fsZds.join(session.project.peek().contents.path, name)
      const gate = Promise.withResolvers<undefined>()
      pendingReads.set(path, gate.promise)
      return () => {
        pendingReads.delete(path)
        gate.resolve(undefined)
      }
    }, name)
}

export async function holdModelingOpen(page: Page) {
  const viewport = page.getByTestId('stream')
  await expect
    .poll(() => viewport.evaluate((element) => !!element.playwrightScene), {
      timeout: 30000,
    })
    .toBe(true)
  return viewport.evaluateHandle(async (element) => {
    const native =
      await element.playwrightScene!.runtime.nativeContextHost.create()
    // Each scene owns a new Context. Gate opening on the shared prototype so
    // the next scene cannot execute against a partially loaded project.
    const prototype: typeof native = Object.getPrototypeOf(native)
    const open = Reflect.get(prototype, 'open_project')
    const execute = Reflect.get(prototype, 'execute')
    const gate = Promise.withResolvers<undefined>()
    const opening = new WeakSet<typeof native>()
    let premature = 0
    prototype.open_project = async function (...args) {
      opening.add(this)
      try {
        await gate.promise
        return await open.apply(this, args)
      } finally {
        opening.delete(this)
      }
    }
    prototype.execute = function (...args) {
      if (opening.has(this)) premature++
      return execute.apply(this, args)
    }
    return () => {
      prototype.open_project = open
      prototype.execute = execute
      gate.resolve(undefined)
      return premature
    }
  })
}

export async function holdEditorWrites(page: Page, path: string) {
  return page.evaluateHandle((targetPath) => {
    const io = window.fsZds
    const write = io.writeFile.bind(io)
    const gate = Promise.withResolvers<undefined>()
    const contents: string[] = []
    Object.assign(io, {
      writeFile: async (...args: Parameters<typeof write>) => {
        const [path, code] = args
        if (path === targetPath) {
          contents.push(new TextDecoder().decode(code))
          await gate.promise
        }
        return write(...args)
      },
    })
    return {
      started: () => contents.length > 0,
      contents: () => contents,
      release: () => gate.resolve(undefined),
      restore: () => Object.assign(io, { writeFile: write }),
    }
  }, path)
}

export function readEditorCode(page: Page) {
  return page
    .getByTestId('native-file-menu')
    .evaluate(
      (element) => element.playwrightProject?.editor?.contents.peek() ?? ''
    )
}

export async function expandFileTreeFolder(page: Page, name: string) {
  const folder = page.getByRole('treeitem', { name, exact: true })
  if ((await folder.getAttribute('aria-expanded')) !== 'true')
    await folder.click()
  await expect(folder).toHaveAttribute('aria-expanded', 'true')
}
