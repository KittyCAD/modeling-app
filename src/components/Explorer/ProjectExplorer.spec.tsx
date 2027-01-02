import {
  ProjectExplorer,
  ProjectExplorerTree,
} from '@src/components/Explorer/ProjectExplorer'
import { keymapService } from '@src/registry/contracts/keymap'
import {
  addPlaceHoldersForNewFileAndFolder,
  type FileExplorerEntry,
} from '@src/components/Explorer/utils'
import { KCLError } from '@src/lang/errors'
import { emptyExecState } from '@src/lang/wasm'
import { app } from '@src/lib/boot'
import { FileAlreadyExists } from '@src/lib/fileSystem/fileOperations'
import toast from 'react-hot-toast'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import type { FileEntry, Project } from '@src/lib/project'
import { platform } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  defaultKeymap,
  PROJECT_EXPLORER_COMMAND_IDS,
} from '@src/registry/extensions/keymap/defaultKeymap'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

beforeAll(async () => {
  await moduleFsViaModuleImport({
    type: StorageName.NodeFS,
    options: {},
  })
})

// Helper functions within this file to create a project and file entries easier to
// populate the unit tests
const projectName = 'project-001'
const applicationDirectory = 'applicationDirectory'

const wasmInstance = {
  import_file_extensions: () => ['step', 'stp', 'stl', 'obj', 'prt'],
} as ModuleType
const createFile = (name: string, parent?: string): FileEntry => {
  return {
    name: name,
    path: `/${applicationDirectory}/${projectName}/${parent}${name}`,
    children: null,
  }
}
const createFolder = (name: string, children?: FileEntry[]): FileEntry => {
  return {
    name: name,
    path: `/${applicationDirectory}/${projectName}/${name}`,
    children: children || [],
  }
}
const fireModKeyDown = (key: string, code: string) => {
  fireEvent.keyDown(window, {
    key,
    code,
    ctrlKey: true,
    metaKey: true,
  })
}
const deleteShortcutKeys =
  platform() === 'linux' ? ['Backspace', 'Delete'] : ['Backspace']
const oneFile: FileEntry = createFile('main.kcl')
const PROJECT_TEMPLATE: Project = {
  metadata: null,
  kcl_file_count: 0,
  directory_count: 0,
  default_file: `${applicationDirectory}/${projectName}/main.kcl`,
  path: `${applicationDirectory}/${projectName}`,
  name: projectName,
  children: [],
  readWriteAccess: true,
}
let project: Project = PROJECT_TEMPLATE

describe('ProjectExplorer', () => {
  beforeEach(() => {
    // reset the project before each test
    project = JSON.parse(JSON.stringify(PROJECT_TEMPLATE))
  })
  afterEach(() => {
    cleanup()
  })
  it('should render no rows', () => {
    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')
    expect(container.childNodes.length).toBe(0)
  })
  it.each([
    ['main.kcl', 'file box'],
    ['bracket.STEP', 'box'],
    ['bracket.stp', 'box'],
    ['bracket.stl', 'box'],
    ['bracket.obj', 'box'],
    ['bracket.prt.2', 'box'],
    ['bracket.step.png', 'file'],
    ['step', 'file'],
  ])('renders %s with the %s icon', (name, icon) => {
    const entry = createFile(name)
    project.children = [entry]
    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={entry}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')
    const file = screen.getByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(1)
    expect(file.innerText).toBe(name)
    expect(file).toContainElement(screen.getByLabelText(icon))
  })
  it('should render two files A-Z', () => {
    project.children = [createFile('main.kcl'), createFile('dog.kcl')]
    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')
    const file = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(2)
    expect(file.length).toBe(2)
    expect(file[0].innerText).toBe('dog.kcl')
    expect(file[1].innerText).toBe('main.kcl')
  })
  it('marks files with errors and their parents without marking similarly named siblings', () => {
    const bad = createFile('bad.kcl', 'parts/')
    const copy = createFile('model.kcl_copy.kcl', '')
    const model = createFile('model.kcl', '')
    project.children = [
      createFolder('part'),
      createFolder('parts', [bad]),
      model,
      copy,
    ]

    const errors = app.singletons.kclManager.errorsSignal
    const previous = errors.peek()
    onTestFinished(() => {
      errors.value = previous
    })
    const state = emptyExecState()
    errors.value = [bad, copy].map(
      ({ path }) =>
        new KCLError(
          'syntax',
          'Unexpected token',
          [0, 1, 1],
          [],
          [],
          state.variables,
          state.operations,
          state.artifactGraph,
          { 1: { type: 'Local', value: path, original_import_path: null } },
          null
        )
    )

    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={model}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={vi.fn()}
        onRowEnter={vi.fn()}
        readOnly={false}
        canNavigate={true}
      />
    )
    const row = (name: string) => screen.getByRole('treeitem', { name })
    expect.soft(row('parts')).toHaveTextContent('•')
    expect.soft(row('part')).not.toHaveTextContent('•')
    expect.soft(row(copy.name)).toHaveTextContent('•')
    expect.soft(row(model.name)).not.toHaveTextContent('•')
  })
  it('should render one folder', () => {
    project.children = [createFolder('parts')]
    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')
    const items = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(1)
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')
  })
  it('should render one folder with one hidden file', () => {
    const mainFile = createFile('main.kcl')
    project.children = [createFolder('parts', [mainFile])]
    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')
    const items = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(1)
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')
  })
  it('should render nested main.kcl file on load since it is the loaded file. All folders above opened.', () => {
    const mainFile = createFile('main.kcl', 'parts/')
    project.children = [createFolder('parts', [mainFile])]
    addPlaceHoldersForNewFileAndFolder(project.children, project.path)
    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={mainFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
        overrideApplicationProjectDirectory="applicationDirectory/"
      />
    )
    const container = screen.getByTestId('file-explorer')
    const items = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(2)
    expect(items.length).toBe(2)
    expect(items[0].innerText).toBe('parts')
    expect(items[1].innerText).toBe('main.kcl')
    expect(items[1]).toHaveAttribute('aria-selected', 'true')
  })
  it('should select the current file when it changes after load', async () => {
    const rootFile = createFile('main.kcl')
    const importedMainFile = createFile('main.kcl', 'shared-project/')
    project.children = [
      rootFile,
      createFolder('shared-project', [importedMainFile]),
    ]
    addPlaceHoldersForNewFileAndFolder(project.children, project.path)
    const { rerender } = render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={rootFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
        overrideApplicationProjectDirectory="applicationDirectory/"
      />
    )

    rerender(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={importedMainFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
        overrideApplicationProjectDirectory="applicationDirectory/"
      />
    )

    await waitFor(() => {
      const items = screen.getAllByTestId('file-tree-item')
      const selectedRows = items.filter(
        (item) => item.getAttribute('aria-selected') === 'true'
      )
      expect(selectedRows).toHaveLength(1)
      expect(selectedRows[0].innerText).toBe('main.kcl')
      expect(items[0].innerText).toBe('shared-project')
      expect(selectedRows[0]).toBe(items[1])
    })
  })
  it('should not handle Enter outside of the explorer when the current file is selected', async () => {
    project.children = [oneFile]
    const onRowEnter = vi.fn()

    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={onRowEnter}
        readOnly={false}
        canNavigate={true}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('file-tree-item')).toHaveAttribute(
        'aria-selected',
        'true'
      )
    })

    fireEvent.keyDown(window, { key: 'Enter' })

    expect(onRowEnter).not.toHaveBeenCalled()
  })
  it('should handle Enter through the keymap after the explorer row is clicked', async () => {
    project.children = [oneFile]
    const onRowEnter = vi.fn()

    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={onRowEnter}
        readOnly={false}
        canNavigate={true}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('file-tree-item')).toHaveAttribute(
        'aria-selected',
        'true'
      )
    })

    fireEvent.click(screen.getByText('main.kcl'))
    fireEvent.keyDown(window, { key: 'Enter' })

    await waitFor(() => {
      expect(onRowEnter).toHaveBeenCalledTimes(1)
    })
    expect(onRowEnter.mock.calls[0][0].path).toBe(oneFile.path)
  })
  it('restores tree focus after Escape or an empty F2 rename', async () => {
    project.children = [oneFile]

    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('file-tree-item')).toHaveAttribute(
        'aria-selected',
        'true'
      )
    })

    fireEvent.click(screen.getByText('main.kcl'))
    fireEvent.keyDown(window, { key: 'F2' })

    const input = await screen.findByRole('textbox', { name: 'Rename file' })
    expect(input).toHaveAttribute('placeholder', 'main.kcl')
    await waitFor(() => expect(input).toHaveFocus())

    fireEvent.change(input, { target: { value: 'draft.kcl' } })
    fireEvent.keyDown(input, { key: 'Escape' })

    await waitFor(() => expect(screen.getByRole('tree')).toHaveFocus())
    expect(screen.getByRole('treeitem')).toHaveTextContent('main.kcl')

    fireEvent.keyDown(window, { key: 'F2' })
    const blank = await screen.findByRole('textbox', { name: 'Rename file' })
    await waitFor(() => expect(blank).toHaveFocus())
    fireEvent.change(blank, { target: { value: '' } })
    fireEvent.keyDown(blank, { key: 'Enter' })
    fireEvent.keyUp(blank, { key: 'Enter' })

    await waitFor(() => expect(screen.getByRole('tree')).toHaveFocus())
    expect(screen.getByRole('treeitem')).toHaveTextContent('main.kcl')
  })
  it('names the conflicting entry when a rename is rejected', async ({
    onTestFinished,
  }) => {
    project.children = [oneFile]
    const notice = vi.spyOn(toast, 'error').mockReturnValue('error')
    onTestFinished(() => notice.mockRestore())
    render(
      <ProjectExplorerTree
        host={{
          commands: app.commands,
          fileOperations: app.fileOperations,
          keymap: app.registry.optional(keymapService),
          rowContextMenuItems: [],
          errors: [],
          defaultUnit: 'mm',
          isCurrent: () => true,
          refresh: vi.fn(),
          open: vi.fn(),
          remove: vi.fn(),
          flush: vi.fn(),
          rename: (path, destination) =>
            Promise.reject(
              new FileAlreadyExists({
                operation: 'rename',
                path,
                destination,
                cause: new Error('Name already exists.'),
                message: 'Unable to rename an internal project path',
              })
            ),
        }}
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={vi.fn()}
        onRowEnter={vi.fn()}
        readOnly={false}
        canNavigate={true}
      />
    )

    fireEvent.click(await screen.findByText('main.kcl'))
    fireEvent.keyDown(window, { key: 'F2' })
    const field = await screen.findByRole('textbox', { name: 'Rename file' })
    fireEvent.change(field, { target: { value: 'copy' } })
    fireEvent.keyUp(field, { key: 'Enter' })

    await waitFor(() => expect(notice).toHaveBeenCalledTimes(1))
    expect(notice.mock.calls[0][0]).toBe(
      '“copy.kcl” already exists here. Choose a different name.'
    )
  })
  it('enables paste after copying until the source path disappears', async () => {
    project.children = [oneFile]

    const explorer = (project: Project) => (
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )

    const { rerender } = render(explorer(project))
    await waitFor(() => {
      expect(screen.getByTestId('file-tree-item')).toHaveAttribute(
        'aria-selected',
        'true'
      )
    })

    fireEvent.click(screen.getByText('main.kcl'))
    fireModKeyDown('c', 'KeyC')
    fireEvent.contextMenu(screen.getByText('main.kcl'))

    await waitFor(() => {
      expect(screen.getByTestId('context-menu-paste')).not.toHaveAttribute(
        'disabled'
      )
    })

    fireEvent.keyDown(window, { key: 'Escape' })
    const renamed = createFile('renamed.kcl')
    rerender(explorer({ ...project, children: [renamed] }))
    rerender(
      explorer({ ...project, children: [renamed, createFile('main.kcl')] })
    )
    fireEvent.contextMenu(screen.getByText('renamed.kcl'))
    expect(screen.getByTestId('context-menu-paste')).toHaveAttribute('disabled')
  })
  it.each(deleteShortcutKeys)('confirms deletion with Mod+%s', async (key) => {
    project.children = [oneFile]

    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('file-tree-item')).toHaveAttribute(
        'aria-selected',
        'true'
      )
    })

    fireEvent.click(screen.getByText('main.kcl'))
    fireModKeyDown(key, key)

    await waitFor(() => {
      expect(screen.getByTestId('delete-confirmation')).toBeInTheDocument()
    })
  })
  it('should define default keymap bindings for project explorer file operations', () => {
    expect(defaultKeymap.bindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: PROJECT_EXPLORER_COMMAND_IDS.delete,
          keystrokes: ['mod+backspace'],
        }),
        expect.objectContaining({
          id: PROJECT_EXPLORER_COMMAND_IDS.copy,
          keystrokes: ['mod+c'],
        }),
        expect.objectContaining({
          id: PROJECT_EXPLORER_COMMAND_IDS.paste,
          keystrokes: ['mod+v'],
        }),
      ])
    )
  })
  it('continues from the clicked file after closing its menu with Escape', async () => {
    const main = createFile('main.kcl', '')
    const next = createFile('next.kcl', '')
    const onRowEnter = vi.fn()
    project.children = [createFile('first.kcl', ''), main, next]
    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={main}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={vi.fn()}
        onRowEnter={onRowEnter}
        readOnly={false}
        canNavigate={true}
      />
    )

    const row = await screen.findByText('main.kcl')
    fireEvent.click(row)
    fireEvent.contextMenu(row)
    const rename = await screen.findByTestId('context-menu-rename')
    act(() => rename.focus())
    fireEvent.keyDown(rename, { key: 'Escape', code: 'Escape' })
    await waitFor(() => expect(screen.getByRole('tree')).toHaveFocus())
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'Enter' })
    await waitFor(() => expect(onRowEnter).toHaveBeenCalledTimes(1))
    expect(onRowEnter.mock.calls[0][0].path).toBe(next.path)
  })
  it('should move the active row with keymap arrow navigation without resetting to the current file', async () => {
    const mainFile = createFile('main.kcl')
    const dogFile = createFile('dog.kcl')
    project.children = [mainFile, dogFile]

    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={mainFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )

    await waitFor(() => {
      const rows = screen.getAllByTestId('file-tree-item')
      expect(rows[1]).toHaveAttribute('aria-selected', 'true')
    })

    const [dogRow, mainRow] = screen.getAllByTestId('file-tree-item')
    expect(dogRow.innerText).toBe('dog.kcl')
    expect(mainRow.innerText).toBe('main.kcl')
    const revealDog = vi.fn()
    dogRow.scrollIntoView = revealDog

    const explorer = screen.getByRole('tree', { name: 'Files Explorer' })
    expect(explorer).not.toHaveAttribute('aria-activedescendant')
    fireEvent.click(mainRow)
    expect(explorer).toHaveFocus()
    expect(mainRow.className).toContain('outline-primary')
    expect(mainRow.id).toBeTruthy()
    expect(explorer).toHaveAttribute('aria-activedescendant', mainRow.id)

    fireEvent.keyDown(window, { key: 'ArrowUp' })

    await waitFor(() => {
      expect(dogRow.className).toContain('outline-primary')
      expect(dogRow.id).toBeTruthy()
      expect(dogRow.id).not.toBe(mainRow.id)
      expect(explorer).toHaveAttribute('aria-activedescendant', dogRow.id)
    })
    expect(mainRow).toHaveAttribute('aria-selected', 'true')
    expect(revealDog).toHaveBeenCalledWith(
      expect.objectContaining({ block: 'nearest' })
    )
    const revealMain = vi.fn()
    mainRow.scrollIntoView = revealMain
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    await waitFor(() =>
      expect(revealMain).toHaveBeenCalledWith(
        expect.objectContaining({ block: 'nearest' })
      )
    )
  })
  it('should collapse and reopen the current file parent folder with keymap arrow navigation', async () => {
    const mainFile = createFile('main.kcl', 'parts/')
    project.children = [createFolder('parts', [mainFile])]
    addPlaceHoldersForNewFileAndFolder(project.children, project.path)

    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={mainFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
        overrideApplicationProjectDirectory="applicationDirectory/"
      />
    )

    await waitFor(() => {
      const rows = screen.getAllByTestId('file-tree-item')
      expect(rows).toHaveLength(2)
      expect(rows[1]).toHaveAttribute('aria-selected', 'true')
    })

    fireEvent.click(screen.getByText('main.kcl'))
    fireEvent.keyDown(window, { key: 'ArrowUp' })

    await waitFor(() => {
      expect(screen.getAllByTestId('file-tree-item')[0].className).toContain(
        'outline-primary'
      )
    })

    // Background feature loading refreshes app commands while the tree is focused.
    await act(async () => {
      app.syncAppCommands()
      await app.registryReady
    })

    fireEvent.keyDown(window, { key: 'ArrowLeft' })

    await waitFor(() => {
      const rows = screen.getAllByTestId('file-tree-item')
      expect(rows).toHaveLength(1)
      expect(rows[0].innerText).toBe('parts')
      expect(rows[0]).toHaveAttribute('aria-expanded', 'false')
    })

    fireEvent.keyDown(window, { key: 'ArrowRight' })

    await waitFor(() => {
      const rows = screen.getAllByTestId('file-tree-item')
      expect(rows).toHaveLength(2)
      expect(rows[0].innerText).toBe('parts')
      expect(rows[0]).toHaveAttribute('aria-expanded', 'true')
      expect(rows[1].innerText).toBe('main.kcl')
      expect(rows[1]).not.toHaveAttribute('aria-expanded')
    })
  })
  it('should only collapse the focused folder when it is the first child', async () => {
    const mainFile = createFile('main.kcl', 'parts/very/cool/')
    project.children = [
      createFolder('parts', [
        createFolder('very', [createFolder('cool', [mainFile])]),
      ]),
    ]
    addPlaceHoldersForNewFileAndFolder(project.children, project.path)
    render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={mainFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
        overrideApplicationProjectDirectory="applicationDirectory/"
      />
    )
    const container = screen.getByTestId('file-explorer')
    const items = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(4)
    expect(items.length).toBe(4)
    expect(items[0].innerText).toBe('parts')
    expect(items[1].innerText).toBe('very')
    expect(items[2].innerText).toBe('cool')
    expect(items[3].innerText).toBe('main.kcl')

    fireEvent.click(screen.getByText('main.kcl'))
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    fireEvent.keyDown(window, { key: 'ArrowLeft' })

    await waitFor(() => {
      expect(screen.getByRole('treeitem', { name: 'cool' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
    })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(await screen.findByText('main.kcl')).toBeInTheDocument()
  })
  it('should render a folder then render the file when the folder is clicked', () => {
    const mainFile = createFile('main.kcl')
    project.children = [createFolder('parts', [mainFile])]
    const { getByText } = render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')

    let items = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(1)
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')

    fireEvent.click(getByText('parts'))

    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(2)
    expect(items[0].innerText).toBe('parts')
    expect(items[1].innerText).toBe('main.kcl')
  })
  it('should open and close a single folder with 1 file', () => {
    const mainFile = createFile('main.kcl')
    project.children = [createFolder('parts', [mainFile])]
    const { getByText } = render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')

    let items = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(1)
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')

    fireEvent.click(getByText('parts'))

    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(2)
    expect(items[0].innerText).toBe('parts')
    expect(items[1].innerText).toBe('main.kcl')

    fireEvent.click(getByText('parts'))

    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')
  })
  it('should collapse all folders which will hide one file and show one folder', () => {
    const mainFile = createFile('main.kcl')
    project.children = [createFolder('parts', [mainFile])]
    const { getByText, rerender } = render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')

    let items = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(1)
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')

    fireEvent.click(getByText('parts'))

    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(2)
    expect(items[0].innerText).toBe('parts')
    expect(items[1].innerText).toBe('main.kcl')

    // collapsePressed since a new time stamp came in!
    rerender(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={performance.now()}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )

    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')
  })
  it('labels the empty field for a new file', () => {
    const mainFile = createFile('main.kcl')
    project.children = [createFolder('parts', [mainFile])]
    addPlaceHoldersForNewFileAndFolder(project.children, project.path)
    const { rerender } = render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')

    let items = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(1)
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')

    rerender(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={performance.now()}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )

    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(2)
    expect(items[0].innerText).toBe('parts')

    expect(screen.getByRole('textbox', { name: 'New file name' })).toHaveValue(
      ''
    )
  })
  it.each([
    ['file', 'Escape'],
    ['folder', 'Enter'],
  ])(
    'resumes at the selected file after canceling a new %s with %s',
    async (kind, key) => {
      project.children = [
        createFile('first.kcl'),
        oneFile,
        createFile('next.kcl'),
      ]
      addPlaceHoldersForNewFileAndFolder(project.children, project.path)
      const onRowEnter = vi.fn()
      const props = {
        wasmInstance,
        project,
        file: oneFile,
        onRowClicked: vi.fn(),
        onRowEnter,
        createFilePressed: -1,
        createFolderPressed: -1,
        refreshExplorerPressed: -1,
        collapsePressed: -1,
        readOnly: false,
        canNavigate: true,
      }
      const { rerender } = render(<ProjectExplorer {...props} />)
      fireEvent.click(screen.getByText('main.kcl'))
      fireEvent.click(document.body)
      rerender(
        <ProjectExplorer
          {...props}
          createFilePressed={kind === 'file' ? 1 : -1}
          createFolderPressed={kind === 'folder' ? 1 : -1}
        />
      )
      const input = await screen.findByRole('textbox', {
        name: `New ${kind} name`,
      })
      await waitFor(() => expect(input).toHaveFocus())
      fireEvent.keyDown(input, { key })
      if (key === 'Enter') fireEvent.keyUp(input, { key })
      await waitFor(() => expect(screen.getByRole('tree')).toHaveFocus())
      fireEvent.keyDown(window, { key: 'ArrowDown' })
      expect(
        screen.getByRole('treeitem', { name: 'next.kcl' }).className
      ).toContain('outline-primary')
      fireEvent.keyDown(window, { key: 'Enter' })
      expect(onRowEnter).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'next.kcl' }),
        2
      )
    }
  )
  it('should create a file in the folder targeted by the toolbar or context menu', async () => {
    project.children = [
      createFolder('active-folder'),
      createFolder('selected-folder'),
    ]
    addPlaceHoldersForNewFileAndFolder(project.children, project.path)
    const { rerender } = render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )

    const activeFolder = screen.getByRole('treeitem', {
      name: 'active-folder',
    })
    const selectedFolder = screen.getByRole('treeitem', {
      name: 'selected-folder',
    })
    fireEvent.click(selectedFolder)
    fireEvent.click(selectedFolder)
    expect(selectedFolder).toHaveAttribute('aria-expanded', 'false')

    fireEvent.keyDown(window, { key: 'ArrowUp' })
    await waitFor(() => {
      expect(activeFolder.className).toContain('outline-primary')
    })
    expect(selectedFolder).toHaveAttribute('aria-selected', 'true')

    rerender(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={performance.now()}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )

    expect(selectedFolder).toHaveAttribute('aria-expanded', 'true')
    expect(activeFolder).not.toHaveAttribute('aria-expanded', 'true')
    const newFileRow = screen
      .getByTestId('file-rename-field')
      .closest('[role="treeitem"]')
    expect(selectedFolder.nextElementSibling).toBe(newFileRow)
    expect(newFileRow).toHaveAttribute('aria-level', '2')

    fireEvent.keyDown(screen.getByTestId('file-rename-field'), {
      key: 'Escape',
    })
    await waitFor(() => {
      expect(screen.queryByTestId('file-rename-field')).not.toBeInTheDocument()
    })

    fireEvent.contextMenu(activeFolder)
    fireEvent.click(await screen.findByTestId('context-menu-create-file'))

    const contextMenuFileRow = screen
      .getByTestId('file-rename-field')
      .closest('[role="treeitem"]')
    expect(activeFolder.nextElementSibling).toBe(contextMenuFileRow)
    expect(contextMenuFileRow).toHaveAttribute('aria-level', '2')
  })
  it('labels the empty field for a new folder', () => {
    const mainFile = createFile('main.kcl')
    project.children = [createFolder('parts', [mainFile])]
    addPlaceHoldersForNewFileAndFolder(project.children, project.path)
    const { rerender } = render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')

    let items = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(1)
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')

    rerender(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={performance.now()}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )

    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(2)
    // The folder is shifted down because placeholders always render to the top of the correct tree level it is in.
    expect(items[1].innerText).toBe('parts')

    expect(
      screen.getByRole('textbox', { name: 'New folder name' })
    ).toHaveValue('')
  })
  it('should press create file, press create folder, press create file', () => {
    /**
     * This test would create a file see the placeholder, the user would create a folder
     * so in place it would update to be create a folder workflow even though no create file was made
     * then we click create file again to swap from folder to file.
     * e.g. When you create your input field will always put up no matter what and the other one will hide
     */
    const mainFile = createFile('main.kcl')
    project.children = [createFolder('parts', [mainFile])]
    addPlaceHoldersForNewFileAndFolder(project.children, project.path)

    const { rerender } = render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')
    let items = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(1)
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')
    rerender(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={performance.now()}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(2)
    expect(items[0].innerText).toBe('parts')
    let renameField = screen.getByTestId('file-rename-field')
    expect(renameField.innerText).toBe('')
    rerender(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={performance.now()}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(2)
    expect(items[1].innerText).toBe('parts')
    renameField = screen.getByTestId('file-rename-field')
    expect(renameField.innerText).toBe('')
    rerender(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={performance.now()}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(2)
    expect(items[0].innerText).toBe('parts')
    renameField = screen.getByTestId('file-rename-field')
    expect(renameField.innerText).toBe('')
  })
  it('should open parent folder, open child folder, close parent, then open parent, to see child open.', () => {
    /**
     * Whenever you open any folder it will stay open until you close it. When you close a parent it is hidden but it is still open behind the scenes.
     * This allows you to save the state of the visibility when you open or close a parent folder and the children are already opened.
     */
    const mainFile = createFile('main.kcl', 'parts/very/cool/')
    project.children = [
      createFolder('parts', [
        createFolder('very', [createFolder('cool', [mainFile])]),
      ]),
    ]
    addPlaceHoldersForNewFileAndFolder(project.children, project.path)
    // file={oneFile} is purposefully mismatched to not open these folders on initialization
    const { getByText } = render(
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={project}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={(row: FileExplorerEntry, index: number) => {}}
        onRowEnter={(row: FileExplorerEntry, index: number) => {}}
        readOnly={false}
        canNavigate={true}
      />
    )
    const container = screen.getByTestId('file-explorer')
    let items = screen.getAllByTestId('file-tree-item')
    expect(container.childNodes.length).toBe(1)
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')
    fireEvent.click(getByText('parts'))
    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(2)
    expect(items[0].innerText).toBe('parts')
    expect(items[1].innerText).toBe('very')
    fireEvent.click(getByText('very'))
    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(3)
    expect(items[0].innerText).toBe('parts')
    expect(items[1].innerText).toBe('very')
    expect(items[2].innerText).toBe('cool')
    fireEvent.click(getByText('parts'))
    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(1)
    expect(items[0].innerText).toBe('parts')
    fireEvent.click(getByText('parts'))
    items = screen.getAllByTestId('file-tree-item')
    expect(items.length).toBe(3)
    expect(items[0].innerText).toBe('parts')
    expect(items[1].innerText).toBe('very')
    expect(items[2].innerText).toBe('cool')
  })
  it('reaches the last row with one Arrow Up after a folder disappears', () => {
    const roof = createFile('roof.kcl', '')
    const parts = [1, 2, 3].map((n) => createFile(`part${n}.kcl`, 'parts/'))
    const onRowEnter = vi.fn()
    const tree = (children: FileEntry[]) => (
      <ProjectExplorer
        wasmInstance={wasmInstance}
        project={{ ...project, children }}
        file={oneFile}
        createFilePressed={-1}
        createFolderPressed={-1}
        refreshExplorerPressed={-1}
        collapsePressed={-1}
        onRowClicked={() => {}}
        onRowEnter={onRowEnter}
        readOnly={false}
        canNavigate={true}
      />
    )

    const { rerender } = render(
      tree([createFolder('parts', parts), oneFile, roof])
    )
    fireEvent.click(screen.getByText('parts'))
    for (let i = 0; i < parts.length; i++) {
      fireEvent.keyDown(window, { key: 'ArrowDown' })
    }

    rerender(tree([oneFile, roof]))
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    expect(screen.getByRole('treeitem', { name: roof.name })).toHaveClass(
      'outline-primary'
    )
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(onRowEnter).toHaveBeenCalledWith(
      expect.objectContaining({ path: roof.path }),
      1
    )
  })
})
