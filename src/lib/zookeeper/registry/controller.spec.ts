import { provide, Registry } from 'plankton'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import saveExtension from '@src/lib/save/registry'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { signal } from '@preact/signals-core'
import { decode } from '@msgpack/msgpack'
import { createTwoFilesPatch } from 'diff'
import toast from 'react-hot-toast'
import { expect, it, vi } from 'vitest'
import { waitFor } from 'xstate'
import type { BillingRegistryService } from '@src/lib/billing/registry/contract'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import nodefs from '@src/lib/fs-zds/nodefs'
import type { ZDSProject } from '@src/lib/projectSession'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import { KCL_MIGRATION_PROMPT } from '@src/lib/zookeeper/kclMigrationRestore'
import { openingEdits } from '@src/lib/zookeeper/openingEdits'
import { createZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import {
  ControllableSetupWebSocket,
  encodeReplayMessage,
} from '@src/lib/zookeeper/testUtils'
import {
  isMlCopilotUserRequest,
  NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS,
  ZookeeperManagerStates,
  ZookeeperManagerTransitions,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { buildModelingMachineInput } from '@src/unitTestUtils'

it('sends saved KCL with a Projects follow-up after leaving the editor', () =>
  exerciseEdit('projects'))

it('sends updated KCL with a queued follow-up when another Workspace chat is open', () =>
  exerciseEdit('detached'))

it.each([
  'buffered edits',
  'buffered edits and completion',
  'buffered original completion',
] as const)(
  'applies both files in order after reconnect with %s while detached',
  exerciseEdit
)

const recoveryCases = [
  'buffered live mismatch',
  'buffered replay mismatch',
  'buffered fresh live',
  'buffered fresh replay',
  'buffered fresh paged',
  'buffered fresh saved file modified',
  'buffered fresh saved file modified after setup',
  'buffered fresh saved file created',
  'buffered fresh saved file deleted',
  'buffered fresh saved file missing diff',
  'buffered fresh first edit after new prompt',
  'buffered fresh first edit after new prompt before setup',
  'buffered fresh first edit after new prompt split',
  'buffered fresh first edit after new prompt with local edit',
  'buffered fresh first edit after new prompt with local edit split',
  'buffered fresh first edit after new prompt timestamped',
  'buffered first edit after new prompt interrupted with local edit',
  'buffered first edit after new prompt interrupted with local edit split',
  'buffered first edit after new prompt interrupted with local edit before setup',
  'buffered fresh local prompt with unavailable history',
  'buffered fresh local prompt with unavailable history echo',
  'buffered fresh local prompt with unavailable history timeout',
  'buffered fresh local prompt with long history',
  'buffered fresh local prompt with long history echo',
  'buffered fresh local prompt with long history cancel',
  'buffered fresh local prompt with long history mixed',
  'buffered fresh local prompt with long history mixed echo',
  'buffered fresh local prompt with long history unconfirmed',
  'buffered fresh local prompt with long history repeated batch unconfirmed',
  'buffered fresh local prompt with long history repeated batch queued unconfirmed',
  'buffered fresh local prompt with long history repeated batch timeout unconfirmed',
  'buffered fresh local prompt with long history without a prompt ID',
  'buffered fresh local prompt with long history without a prompt ID or project ID',
  'buffered fresh local prompt with long history without a prompt ID or project ID missing name',
  'buffered fresh local prompt with long history without a prompt ID or project ID other project',
  'buffered fresh local prompt with long history newer page',
  'buffered fresh local prompt with long history newer page echo',
  'buffered fresh local prompt with long history newer page split',
  'buffered fresh local prompt with long history delayed completion',
  'buffered fresh local prompt with long history delayed completion echo',
  'buffered fresh local prompt with long history delayed completion split',
  'buffered fresh local prompt with long history delayed completion stale during lookup',
  'buffered fresh local prompt with long history delayed completion stale during lookup echo',
  'buffered fresh local prompt with long history delayed completion stale after lookup',
  'buffered fresh local prompt with long history delayed completion stale older page during lookup',
  'buffered fresh local prompt with long history delayed completion stale older page after lookup',
  'buffered fresh local prompt with long history delayed completion stale older page partial',
  'buffered fresh local prompt with long history delayed completion stale on reconnect',
  'buffered fresh local prompt with long history delayed completion stale on reconnect split',
  'buffered fresh local prompt with long history trailing duplicate',
  'buffered fresh local prompt with long history trailing duplicate echo',
  'buffered fresh local prompt with long history repeated prompt echo',
  'buffered fresh local prompt with long history repeated prompt cancel',
  'buffered fresh local prompt with long history repeated prompt anonymous',
  'buffered fresh local prompt with long history repeated prompt late activity',
  'buffered fresh local prompt with long history no diff',
  'buffered fresh local prompt with long history no diff echo',
  'buffered fresh local prompt with long history no diff manual save',
  'buffered fresh local prompt with long history no diff newer page split',
  'buffered fresh local prompt with long history no diff unconfirmed',
  'buffered fresh local prompt with long history progress',
  'buffered fresh local prompt with long history progress echo',
  'buffered fresh peer baseline deletion',
  'buffered fresh peer baseline deletion restored',
  'buffered fresh peer baseline modification',
  'buffered fresh peer baseline modification restored',
  'buffered fresh peer baseline deletion same prompt',
  'buffered fresh dependent edits',
  'buffered fresh dependent edits manual save',
  'buffered fresh dependent edits across prompts',
  'buffered fresh dependent edits across prompts manual save',
  'buffered fresh dependent edits reconnect',
  'buffered fresh dependent edits reconnect manual save',
  'buffered fresh dependent edits reconnect across prompts',
  'buffered fresh dependent edits one run',
  'buffered fresh dependent edits three runs',
  'buffered fresh dependent edits unfinished',
  'buffered fresh dependent edits mismatched',
  'buffered fresh dependent edits replay only',
  'buffered fresh dependent edits reversed',
  'buffered fresh dependent edits reversed pending',
  'buffered fresh dependent edits reversed manual save',
  'buffered fresh dependent edits reversed reconnect',
  'buffered fresh dependent edits reversed across prompts',
  'buffered fresh dependent edits reversed three runs',
  'buffered fresh dependent edits reversed unfinished',
  'buffered fresh dependent edits reversed one run',
  'buffered fresh dependent edits recreate',
  'buffered fresh dependent edits recreate manual save',
  'buffered fresh dependent edits recreate across prompts',
  'buffered fresh dependent edits recreate reversed',
  'buffered fresh dependent edits recreate reversed unfinished',
  'buffered fresh dependent edits recreate reversed manual save',
  'buffered fresh dependent edits recreate reversed across prompts',
  'buffered fresh dependent edits rebind',
  'buffered fresh dependent edits reversed rebind',
  'buffered fresh dependent edits recreate reversed rebind',
  'buffered fresh dependent edits recreate rebind manual save',
  'buffered fresh peer baseline deletion same run',
  'buffered fresh peer baseline failed modification',
  'buffered fresh peer baseline failed deletion',
  'buffered fresh stalled edit during resume',
  'buffered fresh stalled edit during resume cancel',
  'buffered fresh stalled edit during resume exhausted',
  'buffered fresh stalled edit during resume timeout',
  'buffered fresh stalled edit during resume prompt only',
  'buffered fresh stalled edit during resume prompt only timeout',
  'buffered fresh stalled edit during resume prompt only cancel',
  'buffered fresh stalled edit during resume prompt only exhausted',
  'buffered fresh stalled edit during resume prompt and edit',
  'buffered fresh stalled edit during resume live prompt',
  'buffered fresh stalled edit during resume live prompt timeout',
  'buffered fresh stalled edit during resume live prompt with edit',
  'buffered fresh stalled edit during resume live prompt with edit timeout',
  'buffered fresh stalled edit during resume live prompt delayed text',
  'buffered fresh stalled edit during resume live prompt delayed text timeout',
  'buffered fresh stalled edit during resume live prompt delayed text with edit',
  'buffered fresh stalled edit during resume live prompt delayed text with edit timeout',
  'buffered fresh stalled edit during resume live prompt delayed text with edit first',
  'buffered fresh stalled edit during resume live prompt delayed text with edit first timeout',
  'buffered fresh stalled edit during resume live prompt delayed text with edit between',
  'buffered fresh stalled edit during resume live prompt delayed text with edit between timeout',
  'buffered fresh stalled edit during resume live prompt delayed text final only',
  'buffered first prompt empty replay',
  'buffered first prompt empty replay after setup',
  'buffered first prompt empty replay with edit',
  'buffered first prompt empty replay queued',
  'buffered first prompt empty replay paged',
  'buffered resume snapshot modification after resume',
  'buffered resume snapshot modification restored after resume',
  'buffered resume snapshot deletion after resume',
  'buffered resume snapshot deletion restored after resume',
  'buffered resume snapshot earlier redelivery after resume',
  'buffered resume snapshot prior save after resume',
  'buffered fresh retry cumulative edit',
  'buffered fresh retry cumulative edit after manual save',
  'buffered fresh retry cumulative edit after manual restore',
  'buffered fresh retry nested file',
  'buffered fresh retry nested file with mixed separators',
  'buffered fresh retry nested file after manual save',
  'buffered fresh retry recreated file',
  'buffered fresh retry recreated file manual',
  'buffered live edit after autosave',
  'buffered live edit after autosave second',
  'buffered live edit after autosave delete',
  'buffered live edit after autosave returned',
  'buffered live edit with no diff',
  'buffered live edit with no diff after manual save',
  'buffered fresh live text in paged history',
  'buffered fresh live text in paged history before setup',
  'buffered fresh live text in paged history cancel',
  'buffered recovered baseline across prompts',
  'buffered recovered baseline across prompts saved again',
  'buffered recovered baseline across runs',
  'buffered recovered baseline across runs saved again',
  'buffered fresh recovered creation',
  'buffered fresh recovered creation reversed',
  'buffered fresh recovered creation after setup',
  'buffered fresh recovered creation reversed after setup',
  'buffered fresh recovered creation with manual save',
  'buffered fresh recovered creation already present',
  'buffered paged mismatch',
  'buffered paged cancel',
  'buffered paged after setup',
  'buffered paged timeout',
  'buffered paged load failure',
  'buffered paged reconnect',
  'buffered paged reconnect mismatch',
  'buffered paged reconnect redelivery',
  'buffered paged reconnect unrelated',
  'buffered paged reconnect twice',
  'buffered paged reconnect repeated cursor',
  'buffered paged reconnect three redelivery',
  'buffered paged reconnect overlapping redelivery',
  'buffered paged reconnect overlapping three redelivery',
  'buffered paged reconnect overlapping progress three redelivery',
  'buffered paged reconnect setup failure',
  'buffered paged earlier write timeout',
  'buffered paged earlier write load failure',
  'buffered paged reconnect repeated replay',
  'buffered paged reconnect repeated live',
  'buffered paged reconnect two prompts',
  'buffered paged reconnect two prompts separate pages',
  'buffered paged reconnect editor rebind',
  'buffered paged reconnect two prompts first foreign',
  'buffered paged reconnect two prompts second foreign',
  'buffered paged reconnect delayed edit',
  'buffered paged reconnect superseded delayed edit',
  'buffered paged reconnect stale superseded delayed edit',
  'buffered paged reconnect known prompt superseded delayed edit',
  'buffered paged reconnect newer write',
  'buffered paged reconnect stale newer write',
  'buffered paged reconnect newer write extra page',
  'buffered paged reconnect newer write unrelated',
  'buffered paged reconnect separate drops',
  'buffered paged dropped setup',
  'buffered paged refreshed dropped setup',
  'buffered acknowledged edit',
  'buffered acknowledged edit during active turn',
  'buffered acknowledged edit reversed during active turn',
  'buffered acknowledged edit reversed without echo during active turn',
  'buffered acknowledged edit pending reversed during active turn',
  'buffered acknowledged edit paged reversed during active turn',
  'buffered acknowledged edit reversed with fresh edits during active turn',
  'buffered acknowledged edit paged during active turn',
  'buffered acknowledged edit paged after setup during active turn',
  'buffered acknowledged edit paged without echo during active turn',
  'buffered acknowledged edit without echo during active turn',
  'buffered acknowledged edit pending without echo during active turn',
  'buffered acknowledged edit pending paged without echo during active turn',
  'buffered acknowledged edit migration without echo during active turn',
  'buffered acknowledged edit migration paged without echo during active turn',
  'buffered replayed migration other project',
  'buffered replayed migration other project after setup',
  'buffered replayed migration no project',
  'buffered replayed migration current project',
  'buffered replayed migration current project after setup',
  'buffered fresh replayed migration current project',
  'buffered fresh replayed migration current project after setup',
  'buffered fresh replayed migration current project manual save',
  'buffered fresh replayed migration other project',
  'buffered fresh replayed migration no project',
  'buffered fresh nested deletion and creation',
  'buffered fresh nested deletion and creation after setup',
  'buffered fresh nested deletion and creation manual save',
  'buffered fresh nested deletion and creation forward slash',
  'buffered lagging replay',
  'buffered lagging replay after setup',
  'buffered lagging replay duplicate',
  'buffered lagging replay duplicate after setup',
  'buffered lagging replay same file',
  'buffered lagging replay same file cumulative',
  'buffered lagging replay same file cumulative after setup',
  'buffered lagging replay same file cumulative restored',
  'buffered lagging replay same file new run cumulative',
  'buffered lagging replay same file manual save',
  'buffered lagging replay same file cumulative manual save',
  'buffered lagging replay same file cumulative duplicate',
  'buffered lagging replay second reconnect',
  'buffered lagging replay same file second reconnect',
  'buffered acknowledged edit split during active turn',
  'buffered acknowledged edit paged split during active turn',
  'buffered acknowledged edit across prompts',
  'buffered acknowledged edit after failed write',
  'buffered acknowledged edit after failed write across prompts',
  'buffered acknowledged edit after failed write to two files',
  'buffered acknowledged edit after failed write without echo during active turn',
  'buffered acknowledged edit repeated intentionally',
  'buffered dual replay local first',
  'buffered dual replay foreign first',
  'buffered dual replay anonymous foreign first',
  'buffered dual replay paged local first',
  'buffered dual replay paged anonymous foreign first',
  'buffered dual replay paged anonymous three foreign first',
  'buffered dual replay paged anonymous three local first',
  'buffered dual replay paged anonymous no echo foreign first',
  'buffered dual replay paged anonymous no echo older foreign first',
  'buffered dual replay paged anonymous no echo older local first',
  'buffered dual replay paged anonymous no echo older two pages foreign first',
  'buffered fresh dual replay split after user foreign first',
  'buffered fresh dual replay split after user local first',
  'buffered fresh dual replay split after edit foreign first',
  'buffered fresh dual replay split after edit local first',
  'buffered fresh dual replay split before user foreign first',
  'buffered fresh dual replay split before user local first',
  'buffered fresh dual replay anonymous split before user foreign first',
  'buffered fresh dual replay anonymous split before user local first',
  'buffered fresh dual replay anonymous split after user foreign first',
  'buffered fresh dual replay paged anonymous older split before user foreign first',
  'buffered fresh dual replay paged anonymous older split before user local first',
  'buffered fresh dual replay paged older split after user local first',
  'buffered fresh dual replay paged older split before user foreign first',
  'buffered fresh dual replay paged older split before user local first',
  'buffered fresh dual replay paged progress page before setup local first',
  'buffered fresh dual replay paged progress page before setup foreign first',
  'buffered fresh dual replay paged progress page after setup local first',
  'buffered fresh dual replay paged progress page after setup foreign first',
  'buffered dual replay resumed split after user foreign first',
  'buffered dual replay resumed anonymous split before user foreign first',
  'buffered dual replay resumed paged anonymous older split before user foreign first',
  'buffered dual replay resumed paged anonymous older split before user early completion foreign first',
  'buffered dual replay resumed paged anonymous older split before user early completion reconnect foreign first',
  'buffered fresh queued history',
  'buffered fresh queued history during encoding',
  'buffered settled replay edits',
  'buffered settled replay edits reversed',
  'buffered settled replay edits pending reversed',
  'buffered settled replay edits same file reversed',
  'buffered settled replay edits same file pending reversed',
  'buffered superseded edit at setup',
  'buffered superseded edit after setup',
  'buffered superseded edit anonymous',
  'buffered superseded edit different prompt',
  'buffered superseded edit other project',
  'buffered superseded edit other project with manual save',
  'buffered superseded edit multiple files',
  'buffered superseded edit deleted file',
  'buffered superseded edit unfinished',
  'buffered superseded edit unfinished anonymous',
  'buffered superseded edit unfinished anonymous after setup',
  'buffered unfinished replay edits same file reversed',
  'buffered unfinished replay edits same file anonymous reversed',
  'buffered unfinished replay edits same file split reversed',
  'buffered unfinished replay edits same file anonymous split reversed',
  'buffered unfinished replay edits same file three split reversed',
  'buffered unfinished replay edits same file three anonymous split reversed',
  'buffered unfinished replay edits same file three anonymous split after resume reversed',
  'buffered unfinished replay edits same file anonymous split after resume reversed',
  'buffered unfinished replay edits reversed',
  'buffered retry failed replay on same socket',
  'buffered failed live write after completion',
  'buffered failed live write after completion with echo',
  'buffered failed live write after completion after new user',
  'buffered failed live write after completion superseded',
  'buffered failed live write after completion other file',
  'buffered return to earlier contents after resume',
  'buffered return with unrelated history after resume',
  'buffered return with failed history after resume',
  'buffered return with older run in history after resume',
  'buffered return with stale echo after resume',
  'buffered return with stale echo and unrelated history after resume',
  'buffered return with late stale echo after resume',
  'buffered return with late stale echo before completion after resume',
  'buffered return with late stale echo before completion and queue after resume',
  'buffered return with late stale echo before completion identical and queue after resume',
  'buffered return with late stale echo before completion identical activity after resume',
  'buffered return with late stale echo before completion identical reasoning after resume',
  'buffered return with late stale echo and old completion after resume',
  'buffered return with late stale echo and new run after resume',
  'buffered return with late stale echo and first edit in new run after resume',
  'buffered return with late stale echo and new run stale patch after resume',
  'buffered return with late stale echo and first edit in new run stale patch after resume',
  'buffered return with late stale echo and foreign edit after resume',
  'buffered return with late stale echo and foreign edit after progress after resume',
  'buffered return with stale echo before completion after resume',
  'buffered newer prompt after replay',
  'buffered newer prompt after replay mismatch',
  'buffered newer prompt after replay split after user',
  'buffered newer prompt after replay split after completion',
  'buffered newer prompt after replay split before user',
  'buffered newer prompt after replay split after completion mismatch',
  'buffered newer prompt after replay split after completion unavailable',
  'buffered newer prompt after replay without echo',
  'buffered newer prompt after replay without echo before user',
  'buffered newer prompt after replay without echo before user unavailable',
  'buffered newer prompt after replay without echo before user queued unavailable',
  'buffered newer prompt after replay without echo before user mismatch',
  'buffered newer prompt after replay without echo after user',
  'buffered newer prompt after replay without echo timestamped',
  'buffered newer prompt after replay without echo timestamped before user queued unavailable',
  'buffered newer prompt after replay without echo timestamped before user',
  'buffered stale prompt on older page',
  'buffered stale prompt on older page after setup',
  'buffered stale prompt on older page split',
  'buffered stale prompt on older page during lookup',
  'buffered delayed edit after duplicate completion',
  'buffered delayed edit after duplicate completion split',
  'buffered delayed edit after duplicate completion with echo',
  'buffered delayed edit after duplicate completion during lookup',
  'buffered delayed edit after duplicate completion before setup',
  'buffered delayed edit after duplicate completion intermediate page',
  'buffered delayed edit after duplicate completion intermediate page before setup',
  'buffered delayed edit after duplicate completion intermediate page with echo',
  'buffered delayed edit after duplicate completion intermediate page local',
  'buffered delayed edit after duplicate completion intermediate page exhausted',
  'buffered answered during setup',
  'buffered answered during setup distinct text',
  'buffered answered during setup identical text',
  'buffered answered during setup identical text split',
  'buffered answered during setup new run',
  'buffered answered during setup split',
  'buffered answered during setup paged',
  'buffered answered during setup after old edit',
  'buffered answered during setup after old edit split',
  'buffered mixed project edits',
  'buffered mixed project edits split',
  'buffered mixed project edits reverse',
  'buffered mixed project edits after resume',
  'buffered mixed project edits after resume old run',
  'buffered mixed project edits paged',
  'buffered mixed project edits paged with echo',
  'buffered mixed project edits paged with echo split',
  'buffered mixed project edits paged with echo reverse',
  'buffered mixed project edits paged with echo after resume',
  'buffered mixed project edits paged with echo after resume old run',
  'buffered mixed project edits paged known current run',
  'buffered mixed project edits paged known current run split',
  'buffered mixed project edits paged known current run after resume',
  'buffered mixed project edits paged known current run with echo after resume',
  'buffered duplicate after completion',
  'buffered duplicate after completion split',
  'buffered duplicate after completion split pending',
  'buffered duplicate after completion before last write',
  'buffered duplicate after completion before first write',
  'buffered duplicate after completion before first write pending',
  'buffered duplicate after completion with echo',
  'buffered duplicate after completion after new user',
  'buffered duplicate after completion without prompt',
  'buffered dual replay anonymous no echo local first',
  'buffered retry overlap completed',
  'buffered retry overlap echo',
  'buffered retry overlap missing prompt',
  'buffered retry overlap missing prompt after paging',
] as const

it.each(recoveryCases)(
  'checks the project of edits received during %s',
  exerciseEdit
)

it('shows edits and sends the saved KCL when Modeling opens mid-response', () =>
  exerciseEdit('opening'))

it('updates a clean document before a queued follow-up without a Modeling view', () =>
  exerciseEdit('source'))

it('keeps a saved edit when the Modeling view closes during project refresh', () =>
  exerciseEdit('closing'))

it('reads the project tree once when Modeling edits a non-entry file', () =>
  exerciseEdit('non-entry'))

it('keeps unsaved typing when a Zookeeper write completes', () =>
  exerciseEdit('typing'))

it('keeps newer typing in a bound Modeling view when a Zookeeper write completes', () =>
  exerciseEdit('model-typing'))

it.each(['cloud', 'cloud-workspace'] as const)(
  'uses the saved revision and ignores late tool results in a %s chat',
  exerciseEdit
)

async function exerciseEdit(
  scenario:
    | 'cloud'
    | 'cloud-workspace'
    | 'projects'
    | 'detached'
    | 'buffered edits'
    | 'buffered edits and completion'
    | 'buffered original completion'
    | (typeof recoveryCases)[number]
    | 'opening'
    | 'source'
    | 'typing'
    | 'closing'
    | 'non-entry'
    | 'model-typing'
) {
  const scoped = scenario !== 'projects' && scenario !== 'cloud'
  const cloud = scenario === 'cloud' || scenario === 'cloud-workspace'
  const buffered = scenario.startsWith('buffered ')
  const fresh = scenario.startsWith('buffered fresh')
  const mismatch = scenario.endsWith('mismatch')
  const unrelated = scenario.endsWith('unrelated')
  const paged = scenario.includes('paged')
  const earlierWrite = scenario.includes('earlier write')
  const pendingWrite = scenario.includes('acknowledged edit pending')
  const replayedMigration = scenario.includes('replayed migration')
  const migration = scenario.includes('migration') && !replayedMigration
  const lagging = scenario.includes('lagging replay')
  const repeat =
    scenario.endsWith('repeated replay') || scenario.endsWith('repeated live')
  const twoPrompts = scenario.includes('two prompts')
  const firstForeign = scenario.endsWith('first foreign')
  const secondForeign = scenario.endsWith('second foreign')
  const separate = scenario.endsWith('separate pages')
  const delayed = scenario.endsWith('delayed edit')
  const separateDrops = scenario.endsWith('separate drops')
  const newer = scenario.includes('newer write')
  const three = scenario.includes('three redelivery')
  const conversationId = '12902000-0000-4000-8000-000000000092'
  const background =
    scenario === 'projects' || scenario === 'detached' || buffered
  const typing = scenario === 'typing' || scenario === 'model-typing'
  const bound =
    scenario === 'closing' ||
    scenario === 'model-typing' ||
    scenario === 'non-entry'

  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const fs = createMemoryFileSystem(nodefs.impl)
  const path = fs.resolve('/projects/bracket')
  const mainFile = {
    path: fs.join(path, 'main.kcl'),
    name: 'main.kcl',
    children: null,
  }
  const entry =
    scenario === 'non-entry'
      ? { path: fs.join(path, 'index.kcl'), name: 'index.kcl', children: null }
      : mainFile
  const children = entry === mainFile ? [mainFile] : [mainFile, entry]
  const part = {
    path: fs.join(path, 'part.kcl'),
    name: 'part.kcl',
    children: null,
  }
  if (buffered) children.push(part)
  const cover = {
    path: fs.join(path, 'cover.kcl'),
    name: 'cover.kcl',
    children: null,
  }
  if (three || earlierWrite) children.push(cover)
  const project = createProjectForTest(path, {
    name: 'bracket',
    default_file: entry.path,
    children,
    kcl_file_count: children.length,
    cloudProjectId: cloud ? '12902000-0000-4000-8000-000000000091' : undefined,
  })
  const initialCode = '@settings(kclVersion = 3.0)\ncubeCount = 0\n'
  const savedCode = '@settings(kclVersion = 3.0)\ncubeCount = 20\n'
  await fs.mkdir(path, { recursive: true })
  await fs.writeFile(mainFile.path, new TextEncoder().encode(initialCode))
  if (buffered)
    await fs.writeFile(part.path, new TextEncoder().encode(initialCode))
  if (three || earlierWrite)
    await fs.writeFile(cover.path, new TextEncoder().encode(initialCode))
  if (entry !== mainFile) await fs.writeFile(entry.path, new Uint8Array())

  const { kclManager, wasmInstance } = await buildModelingMachineInput()
  kclManager.path = mainFile.path
  if (cloud) kclManager.adoptStorageSnapshot(path, initialCode)
  else kclManager.updateCodeEditor(initialCode, { shouldWriteToDisk: false })
  const scheduler = createFileOperationsScheduler(fs)
  const operations = scheduler.operations
  const projects = createProjectSessionService(operations)
  const opening = projects.openProject({
    contents: { name: project.name, path, children },
    metadata: { title: project.name, readWriteAccess: true },
  })
  const registry = new Registry()
  await registry.configure([
    provide(projectSessionService, projects),
    editorsExtension,
    saveExtension,
  ])
  const editors = registry.required(editorsService)
  const saving = registry.required(editorSaveService)
  const document = requireSuccess(
    editors.openEditor(mainFile.path, initialCode)
  )
  const model = signal(background || bound ? kclManager : undefined)
  const refreshProject = vi.fn(async () => {
    if (scenario === 'closing') {
      model.value = undefined
    }
    return undefined
  })
  const savedRevision = () => (cloud ? '3' : undefined)
  const refresh = vi.fn()
  const openProject: Pick<
    ZDSProject,
    | 'path'
    | 'files'
    | 'editors'
    | 'projectIORefSignal'
    | 'executingEditor'
    | 'executingFileEntry'
  > = {
    path,
    files: [kclManager],
    editors: new Map([[signal(mainFile.path), kclManager]]),
    projectIORefSignal: signal(project),
    executingEditor: signal(kclManager),
    executingFileEntry: signal(mainFile),
  }
  const activeProject = signal<ZDSProject | undefined>(
    openProject as ZDSProject
  )
  const typed = 'cubeCount = 7\n'
  const finishWrites = Promise.withResolvers<undefined>()
  const previous = Promise.withResolvers<undefined>()
  let startedEarlierWrite = false
  let writes = 0
  const projectOperations = createProjectOperations({
    operations,
    wasm: async () => wasmInstance,
    batch: (_, write) => {
      if (earlierWrite && !startedEarlierWrite) {
        startedEarlierWrite = true
        return previous.promise.then(() => write(operations))
      }
      if (buffered && ++writes === 2 && !mismatch && !unrelated)
        return finishWrites.promise.then(() => write(operations))
      if (pendingWrite && writes === 1)
        return previous.promise.then(() => write(operations))
      if (typing) {
        document.dispatch({
          changes: { from: 0, to: document.state.doc.length, insert: typed },
        })
        if (bound) {
          kclManager.updateCodeEditor(typed, { shouldWriteToDisk: false })
        }
      }
      return write(operations)
    },
  })
  const billing: Pick<BillingRegistryService, 'send'> = { send: vi.fn() }
  ControllableSetupWebSocket.instances = []
  vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
  const controller = createZookeeperSessionController({
    apiToken: 'test-token',
    billing: billing as BillingRegistryService,
    conversationStore: {
      readHistory: async () =>
        fresh
          ? { ids: [conversationId], resumeId: conversationId }
          : { ids: [], resumeId: undefined },
      clearActiveConversation: async () => undefined,
      saveProjectConversationId: async () => undefined,
    },
    fileOperations: operations,
    projectId: fresh || migration || replayedMigration ? 'bracket' : undefined,
    projectReference: project,
    ...(scoped
      ? {
          projectOperations: openingEdits(
            opening,
            projectOperations,
            editors,
            saving
          ),
          refreshOpening: refreshProject,
          projectHost: {
            isDetached: () => !activeProject.value,
            identity: () => activeProject.value,
            project: () => activeProject.value?.projectIORefSignal.value,
            activeEditor: () => activeProject.value && model.value,
            documents: () => ({ editors: editors.editors.peek(), saving }),
            activeFile: () => activeProject.value?.executingFileEntry.value,
            activeSource: () =>
              activeProject.value && {
                file: mainFile,
                code: document.contents.value,
              },
          },
          savedRevision,
        }
      : {
          projectOperations,
          kclManager,
          project: activeProject,
          session: {
            refreshProject: vi.fn(),
            openFile: vi.fn(),
            storageFor: vi.fn().mockReturnValue({ savedRevision, refresh }),
          },
        }),
  })

  try {
    if (migration) controller.migrateKcl()
    else if (!fresh) controller.sendOrQueue('Make 20 cubes', undefined, [])
    await vi.waitFor(() =>
      expect(ControllableSetupWebSocket.instances).toHaveLength(1)
    )
    const [socket] = ControllableSetupWebSocket.instances
    socket.open()
    await expect
      .poll(() => socket.sentPayloads)
      .toContain(JSON.stringify({ type: 'list_modes' }))
    const sentPrompts: Array<{ text: string; mainFile: string }> = []
    let cloudRequest: unknown
    let originalId: string | undefined
    const send = vi
      .spyOn(socket, 'send')
      .mockImplementation((payload: string | Uint8Array) => {
        if (typeof payload === 'string') return
        const request = decode(payload)
        if (!isMlCopilotUserRequest(request)) return
        originalId = request.correlation_id
        if (cloud) cloudRequest = request
        sentPrompts.push({
          text: request.content,
          mainFile: new TextDecoder().decode(
            Uint8Array.from(request.current_files?.['main.kcl'] ?? [])
          ),
        })
      })
    if (!fresh) {
      socket.receive({
        conversation_id: {
          conversation_id: conversationId,
          cloud_project_save: true,
        },
      })
      await waitFor(
        controller.actor,
        (state) => state.context.awaitingResponse,
        {
          timeout: 5_000,
        }
      )
    }
    if (scoped && !cloud && !buffered)
      controller.sendOrQueue('Add one more cube', undefined, [])
    const originalProject = activeProject.peek()
    if (
      background &&
      !scenario.includes('queued history') &&
      !scenario.includes('fresh local prompt')
    )
      activeProject.value = undefined
    if (scenario === 'opening') model.value = kclManager
    const edit = (before: string, after: string, file = 'main.kcl') => ({
      tool_output: {
        result: {
          type: 'edit_kcl_code',
          status_code: 200,
          outputs: { [file]: after },
          zookeeper_edit_patch: {
            run_id: '12902000-0000-4000-8000-000000000093',
            changed_files: [
              {
                path: file,
                status: 'modified',
                diff: createTwoFilesPatch(
                  'a/' + file,
                  'b/' + file,
                  before,
                  after
                ),
              },
            ],
          },
        },
      },
    })
    const receiveEdit = (
      before: string,
      after: string,
      target = socket,
      file = 'main.kcl'
    ) => target.receive(edit(before, after, file))
    if (buffered) {
      let peer = socket
      if (replayedMigration && !fresh)
        socket.receive({
          end_of_stream: { whole_response: 'Original answer.' },
        })
      if (lagging) {
        receiveEdit(initialCode, savedCode)
        await controller.waitForProjectEdits()
        expect(fs.peekText(mainFile.path)).toBe(savedCode)
      }
      const originalSocket =
        migration ||
        scenario.includes('buffered live edit') ||
        (paged && scenario.includes('acknowledged')) ||
        (scenario.endsWith('after resume') &&
          !scenario.includes('mixed project edits'))
      let rebound: Promise<void> | undefined
      if (earlierWrite) {
        receiveEdit(initialCode, typed, socket, cover.name)
        await vi.waitUntil(() => startedEarlierWrite)
      }
      if (!fresh && !originalSocket) {
        socket.closeWithCode(1006)
        controller.reconnect()
        peer = await vi.waitUntil(() => ControllableSetupWebSocket.instances[1])
        peer.open()
        await vi.waitUntil(() =>
          peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
      }
      const request = {
        type: 'user',
        content: 'Update both files',
        correlation_id: delayed ? originalId : 'peer-turn',
        project_id:
          mismatch || firstForeign
            ? 'local:other'
            : fresh || paged
              ? 'local:' + path
              : undefined,
      }
      const secondRequest = {
        ...request,
        content: 'Now update the part',
        correlation_id: 'second-turn',
        project_id: secondForeign ? 'local:other' : 'local:' + path,
      }
      // A separate prompt must describe the version it expects on disk.
      // Exercise both the current file and a stale patch from before the save.
      const currentVersion =
        (newer || scenario.includes('superseded delayed')) &&
        !unrelated &&
        !scenario.includes('stale')
      const secondEdit = edit(currentVersion ? savedCode : initialCode, typed)
      secondEdit.tool_output.result.zookeeper_edit_patch.run_id =
        crypto.randomUUID()
      const end = { end_of_stream: { whole_response: 'Updated.' } }
      const finishSetup = () =>
        peer.receive({ conversation_id: { conversation_id: conversationId } })
      if (scenario.includes('first prompt empty replay')) {
        const original = {
          ...request,
          content: 'Make 20 cubes',
          correlation_id: originalId,
          project_id: 'local:' + path,
        }
        const queued = scenario.endsWith('queued')
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [],
            next_cursor: paged ? 'older' : undefined,
          },
        })
        const late = scenario.endsWith('after setup')
        if (!late) peer.receive(original)
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        if (late) peer.receive(original)
        if (paged) {
          const request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: [],
            },
          })
        }
        const { conversation, awaitingResponse } =
          controller.actor.getSnapshot().context
        expect(conversation?.exchanges.at(-1)?.request).toMatchObject(original)
        expect(awaitingResponse).toBe(true)
        expect(controller.hasPendingWork.peek()).toBe(true)
        expect(peer.sentPayloads).not.toContain(
          JSON.stringify({ type: 'system', command: 'continue' })
        )
        if (queued) {
          activeProject.value = originalProject
          controller.sendOrQueue('Check the new file', undefined, [])
        }
        const edited = scenario.endsWith('with edit')
        if (edited) receiveEdit(initialCode, savedCode, peer)
        peer.receive(end)
        await controller.waitForProjectEdits()
        expect(fs.peekText(mainFile.path)).toBe(
          edited ? savedCode : initialCode
        )
        if (queued) {
          await vi.waitUntil(() =>
            peer.sentPayloads.some(
              (value: unknown) =>
                value instanceof Uint8Array &&
                isMlCopilotUserRequest(decode(value))
            )
          )
          peer.receive(end)
        }
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('nested deletion')) {
        const old = fs.join(path, 'parts', 'old.kcl')
        const created = fs.join(path, 'new.kcl')
        const manual = scenario.endsWith('manual save')
        await fs.mkdir(fs.join(path, 'parts'), { recursive: true })
        await operations.writeFile(old, manual ? typed : initialCode)
        const change = edit('', savedCode, 'new.kcl')
        const patch = change.tool_output.result.zookeeper_edit_patch
        Object.assign(patch.changed_files[0], {
          status: 'created',
          contents: savedCode,
        })
        const deletion = edit(
          initialCode,
          '',
          scenario.endsWith('forward slash')
            ? 'parts/old.kcl'
            : 'parts\\old.kcl'
        )
        const file =
          deletion.tool_output.result.zookeeper_edit_patch.changed_files[0]
        Object.assign(file, {
          status: 'deleted',
          previous_contents: initialCode,
        })
        patch.changed_files.push(file)
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [request, change, end].map(encodeReplayMessage),
          },
        })
        const setup = async () => {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        const late = scenario.endsWith('after setup')
        if (late) await setup()
        peer.receive(request)
        peer.receive(change)
        peer.receive(end)
        if (!late) await setup()
        await controller.waitForProjectEdits()
        expect(fs.peekText(created)).toBe(manual ? undefined : savedCode)
        expect(fs.peekText(old)).toBe(manual ? typed : undefined)
        expect(writes).toBe(1)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (lagging || replayedMigration) {
        const same = scenario.includes('same file')
        const manual = scenario.endsWith('manual save')
        const target = same || replayedMigration ? mainFile : part
        const local = scenario.includes('current project')
        const original = {
          ...request,
          project_id: 'local:' + path,
          correlation_id: originalId,
        }
        const migrate = {
          type: 'user',
          content: KCL_MIGRATION_PROMPT,
          project_name: scenario.endsWith('no project')
            ? undefined
            : local
              ? 'local:bracket'
              : 'local:other',
          active_file: mainFile.name,
        }
        const next = edit(
          same && !scenario.includes('cumulative') ? savedCode : initialCode,
          typed,
          target.name
        )
        const old = edit(initialCode, savedCode)
        const newRun = scenario.includes('new run')
        if (newRun)
          next.tool_output.result.zookeeper_edit_patch.run_id =
            crypto.randomUUID()
        const history = replayedMigration
          ? [...(fresh ? [] : [original, end]), migrate, next, end]
          : [original]
        const setup = async () => {
          finishSetup()
          await vi.waitFor(() =>
            expect(controller.actor.getSnapshot().context.ws).toBe(peer)
          )
        }
        finishWrites.resolve(undefined)
        if (manual) await operations.writeFile(mainFile.path, 'manual = 1\n')
        const restored = scenario.endsWith('restored')
        if (restored) await operations.writeFile(mainFile.path, initialCode)
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: history.map(encodeReplayMessage),
          },
        })
        const late = scenario.endsWith('after setup')
        if (late) await setup()
        if (scenario.includes('duplicate')) peer.receive(old)
        peer.receive(next)
        peer.receive(end)
        if (!late) await setup()
        await controller.waitForProjectEdits()
        const expected = manual
          ? 'manual = 1\n'
          : newRun
            ? savedCode
            : restored || (replayedMigration && !local)
              ? initialCode
              : typed
        expect(fs.peekText(target.path)).toBe(expected)
        if (lagging && !same) expect(fs.peekText(mainFile.path)).toBe(savedCode)
        if (scenario.endsWith('second reconnect')) {
          peer.closeWithCode(1006)
          controller.reconnect()
          peer = await vi.waitUntil(
            () => ControllableSetupWebSocket.instances[2]
          )
          peer.open()
          await vi.waitUntil(() =>
            peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
          )
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              messages: [original, old, next, end].map(encodeReplayMessage),
            },
          })
          peer.receive(next)
          peer.receive(end)
          await setup()
          await controller.waitForProjectEdits()
          expect(fs.peekText(target.path)).toBe(expected)
        }
        expect(writes).toBe(lagging ? 2 : local ? 1 : 0)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('dependent edits')) {
        const separate = scenario.includes('across prompts')
        const manual = scenario.endsWith('manual save')
        const mismatched = scenario.endsWith('mismatched')
        const replayOnly = scenario.endsWith('replay only')
        const reversed = scenario.includes('reversed')
        const recreate = scenario.includes('recreate')
        const target = recreate ? part : mainFile
        const first = edit(initialCode, 'cubeCount = 10\n', target.name)
        const third = scenario.endsWith('three runs')
        const middle = edit('cubeCount = 10\n', 'cubeCount = 15\n')
        middle.tool_output.result.zookeeper_edit_patch.run_id =
          crypto.randomUUID()
        const next = edit(
          mismatched
            ? 'cubeCount = 11\n'
            : third
              ? 'cubeCount = 15\n'
              : 'cubeCount = 10\n',
          savedCode,
          target.name
        )
        if (recreate) {
          const deletion = first.tool_output.result
          deletion.outputs = {}
          Object.assign(deletion.zookeeper_edit_patch.changed_files[0], {
            status: 'deleted',
            previous_contents: initialCode,
          })
          Object.assign(
            next.tool_output.result.zookeeper_edit_patch.changed_files[0],
            {
              status: 'created',
              contents: savedCode,
            }
          )
        }
        if (!scenario.endsWith('one run'))
          next.tool_output.result.zookeeper_edit_patch.run_id =
            crypto.randomUUID()
        const records = [
          request,
          first,
          ...(third ? [middle] : []),
          ...(separate ? [end, secondRequest] : []),
          next,
        ]
        const unfinished = scenario.endsWith('unfinished')
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: (unfinished ? records : [...records, end]).map(
              encodeReplayMessage
            ),
          },
        })
        finishWrites.resolve(undefined)
        if (!unfinished) {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        peer.receive(separate && reversed ? secondRequest : request)
        if (!replayOnly) {
          peer.receive(reversed ? next : first)
          if (third) peer.receive(middle)
          if (!scenario.endsWith('pending'))
            await controller.waitForProjectEdits()
        }
        expect(fs.peekText(target.path)).toBe(initialCode)
        if (scenario.includes('rebind')) {
          activeProject.value = originalProject
          await controller.rebindEditor(kclManager)
        }
        if (manual) await operations.writeFile(target.path, typed)
        if (scenario.includes('reconnect')) {
          peer.closeWithCode(1006)
          controller.reconnect()
          peer = await vi.waitUntil(
            () => ControllableSetupWebSocket.instances[1]
          )
          peer.open()
          await vi.waitUntil(() =>
            peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
          )
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              messages: [...records, end].map(encodeReplayMessage),
            },
          })
          finishSetup()
          await vi.waitFor(() =>
            expect(controller.actor.getSnapshot().context.ws).toBe(peer)
          )
          if (!separate) peer.receive(request)
        }
        if (separate) peer.receive(reversed ? request : secondRequest)
        peer.receive(reversed ? first : next)
        if (unfinished) {
          peer.receive(end)
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        await controller.waitForProjectEdits()
        expect(fs.peekText(target.path)).toBe(
          manual ? typed : mismatched || replayOnly ? initialCode : savedCode
        )
        if (!reversed || unfinished) expect(writes).toBe(1)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('peer baseline')) {
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        finishWrites.resolve(undefined)
        peer.receive(request)
        const change = edit(initialCode, savedCode, part.name)
        const failed = scenario.includes('failed')
        if (failed) await operations.writeFile(part.path, typed)
        peer.receive(change)
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(failed ? typed : savedCode)
        const restored = scenario.endsWith('restored')
        if (restored || failed)
          await operations.writeFile(part.path, initialCode)
        if (!scenario.endsWith('same prompt')) {
          peer.receive(end)
          peer.receive(secondRequest)
        }
        const base = failed ? savedCode : initialCode
        const next = edit(base, typed, part.name)
        const result = next.tool_output.result
        if (!scenario.endsWith('same run'))
          result.zookeeper_edit_patch.run_id = crypto.randomUUID()
        const deleting = scenario.includes('deletion')
        if (deleting) {
          result.outputs = {}
          Object.assign(result.zookeeper_edit_patch.changed_files[0], {
            status: 'deleted',
            previous_contents: base,
          })
        }
        peer.receive(next)
        peer.receive(end)
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(
          failed
            ? initialCode
            : !restored
              ? savedCode
              : deleting
                ? undefined
                : typed
        )
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('stalled edit during resume')) {
        activeProject.value = originalProject
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [encodeReplayMessage(secondRequest)],
            next_cursor: 'first',
          },
        })
        finishSetup()
        await vi.waitUntil(() =>
          controller.actor
            .getSnapshot()
            .matches(ZookeeperManagerStates.WaitForContinueCheck)
        )
        const delayed = edit(initialCode, typed, part.name)
        const live = scenario.includes('live prompt')
        const lateText = scenario.includes('delayed text')
        const editFirst = scenario.includes('edit first')
        const between = scenario.includes('edit between')
        const finalOnly = scenario.includes('final only')
        const delta = { delta: { delta: 'Working on the new part.' } }
        const promptOnly =
          scenario.includes('prompt only') ||
          (live && !scenario.includes('with edit'))
        if (promptOnly || live || scenario.includes('prompt and edit'))
          peer.receive(request)
        if (live && !lateText) peer.receive(delta)
        if (!promptOnly && (!lateText || editFirst)) peer.receive(delayed)
        const earlierPage = (messages: unknown[], next_cursor?: string) => {
          const request_id =
            controller.actor.getSnapshot().context.replayPageRequestId
          expect(request_id).toBeTruthy()
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: messages.map(encodeReplayMessage),
              next_cursor,
            },
          })
        }
        earlierPage(
          [{ ...request, correlation_id: 'unrelated' }, end],
          'second'
        )
        if (!lateText) {
          controller.resumeInterruptedTurn()
          expect(controller.isResumingInterruptedTurn.peek()).toBe(true)
        }
        const cancel = scenario.endsWith('cancel')
        if (cancel) controller.cancel()
        const timeout = scenario.endsWith('timeout')
        const exhausted = scenario.endsWith('exhausted')
        if (timeout) {
          const requestId =
            controller.actor.getSnapshot().context.replayPageRequestId
          expect.assert(requestId)
          controller.actor.send({
            type: ZookeeperManagerTransitions.ReplayPageTimeout,
            requestId,
          })
        } else if (exhausted || cancel || live) {
          earlierPage(
            [{ ...request, correlation_id: 'unrelated-2' }, end],
            'third'
          )
        } else earlierPage([request, ...(promptOnly ? [] : [delayed]), end])
        await controller.waitForProjectEdits()
        const command = JSON.stringify({ type: 'system', command: 'continue' })
        if (live) {
          if (lateText) {
            expect(
              controller.actor.getSnapshot().context.awaitingResponse
            ).toBe(false)
            expect(writes).toBe(0)
            if (between) peer.receive(delayed)
            peer.receive(finalOnly ? end : delta)
            if (!promptOnly && !editFirst && !between) peer.receive(delayed)
          }
          const current = controller.actor.getSnapshot().context
          expect(current.conversation?.exchanges.at(-1)?.request).toMatchObject(
            request
          )
          if (finalOnly)
            expect(
              current.conversation?.exchanges.at(-1)?.responses
            ).toContainEqual(end)
          else
            expect(
              current.conversation?.exchanges.at(-1)?.deltasAggregated
            ).toBe('Working on the new part.')
          expect(current.awaitingResponse).toBe(!finalOnly)
          expect(send).not.toHaveBeenCalledWith(command)
          expect(writes).toBe(0)
          if (!finalOnly) peer.receive(end)
          if (!promptOnly) {
            if (lateText && !editFirst && !between && !timeout)
              earlierPage(
                [{ ...request, correlation_id: 'unrelated-3' }, end],
                'fourth'
              )
            peer = await vi.waitUntil(
              () => ControllableSetupWebSocket.instances[1]
            )
            peer.open()
            await vi.waitUntil(() =>
              peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
            )
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                messages: [secondRequest, request, delayed, end].map(
                  encodeReplayMessage
                ),
              },
            })
            finishSetup()
            await vi.waitFor(() =>
              expect(controller.actor.getSnapshot().context.ws).toBe(peer)
            )
            await controller.waitForProjectEdits()
            expect(fs.peekText(part.path)).toBe(typed)
          }
          expect(controller.hasPendingWork.peek()).toBe(false)
          return
        }
        if (!cancel) {
          await vi.waitFor(() => expect(send).toHaveBeenCalledWith(command))
          peer.receive(end)
        } else expect(send).not.toHaveBeenCalledWith(command)
        expect(fs.peekText(part.path)).toBe(
          promptOnly || exhausted || timeout || cancel ? initialCode : typed
        )
        expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('resume snapshot')) {
        const original = {
          ...request,
          correlation_id: originalId,
          project_id: 'local:' + path,
        }
        const previous = edit(initialCode, 'first = 1\n', part.name)
        const priorWrite = scenario.includes('prior save')
        const redelivery = scenario.includes('earlier redelivery')
        finishWrites.resolve(undefined)
        if (priorWrite) {
          peer.receive(previous)
          await controller.waitForProjectEdits()
          expect(fs.peekText(part.path)).toBe('first = 1\n')
        }
        if (redelivery)
          previous.tool_output.result.zookeeper_edit_patch.changed_files[0].diff =
            ''
        await operations.writeFile(part.path, savedCode)
        peer.closeWithCode(1006)
        controller.reconnect()
        peer = await vi.waitUntil(() => ControllableSetupWebSocket.instances[1])
        peer.open()
        await vi.waitUntil(() =>
          peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [
              original,
              ...(priorWrite || redelivery ? [previous] : []),
            ].map(encodeReplayMessage),
          },
        })
        finishSetup()
        await vi.waitUntil(
          () => controller.actor.getSnapshot().context.awaitingResponse
        )
        const sent: unknown = peer.sentPayloads.find(
          (frame: unknown) => frame instanceof Uint8Array
        )
        expect(sent).toBeInstanceOf(Uint8Array)
        if (sent instanceof Uint8Array)
          expect(decode(sent)).toMatchObject({
            type: 'project_context',
            current_files: {
              [part.name]: Array.from(new TextEncoder().encode(savedCode)),
            },
          })
        const restored = scenario.includes('restored')
        if (restored) await operations.writeFile(part.path, initialCode)
        const next = edit(savedCode, typed, part.name)
        const result = next.tool_output.result
        const file = result.zookeeper_edit_patch.changed_files[0]
        file.diff = ''
        const deleting = scenario.includes('deletion')
        if (deleting) {
          result.outputs = {}
          file.status = 'deleted'
        }
        peer.receive(redelivery ? previous : next)
        peer.receive(end)
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(
          redelivery
            ? savedCode
            : restored
              ? initialCode
              : deleting
                ? undefined
                : typed
        )
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('buffered live edit')) {
        expect(sentPrompts[0].mainFile).toBe(initialCode)
        const second = scenario.endsWith('second')
        const unchanged = scenario.endsWith('no diff')
        if (second) {
          receiveEdit(initialCode, savedCode)
          await controller.waitForProjectEdits()
        }
        if (!unchanged) {
          document.dispatch({
            changes: { from: 0, to: document.state.doc.length, insert: typed },
          })
          await fs.writeFile(mainFile.path, new TextEncoder().encode(typed))
          saving.adopt(document, typed)
          expect(saving.state(document).peek().dirty).toBe(false)
        }
        if (scenario.endsWith('returned')) activeProject.value = originalProject
        const deleting = scenario.endsWith('delete')
        const target = deleting ? part : mainFile
        const change = edit(
          initialCode,
          second ? 'width = 14\n' : savedCode,
          target.name
        )
        const result = change.tool_output.result
        const file = result.zookeeper_edit_patch.changed_files[0]
        if (scenario.includes('no diff')) file.diff = ''
        if (deleting) {
          await fs.writeFile(target.path, new TextEncoder().encode(typed))
          Object.assign(file, {
            status: 'deleted',
            previous_contents: initialCode,
          })
          result.outputs = {}
        }
        finishWrites.resolve(undefined)
        socket.receive(change)
        socket.receive(end)
        await controller.waitForProjectEdits()
        const expected = unchanged ? savedCode : typed
        expect(await readTextFile(operations, target.path)).toBe(expected)
        expect(document.contents.peek()).toBe(expected)
        return
      }
      if (scenario.includes('fresh retry recreated file')) {
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        finishWrites.resolve(undefined)
        peer.receive(request)
        peer.receive(edit(initialCode, savedCode, part.name))
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(savedCode)
        const removed = edit(savedCode, '', part.name)
        const result = removed.tool_output.result
        result.outputs = {}
        Object.assign(result.zookeeper_edit_patch.changed_files[0], {
          status: 'deleted',
          previous_contents: savedCode,
        })
        peer.receive(removed)
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBeUndefined()
        const created = edit('', typed, part.name)
        Object.assign(
          created.tool_output.result.zookeeper_edit_patch.changed_files[0],
          {
            status: 'created',
            contents: typed,
          }
        )
        vi.spyOn(projectOperations, 'applyEdits').mockRejectedValueOnce(
          new Error('Could not recreate the file')
        )
        peer.receive(created)
        await controller.waitForProjectEdits()
        peer.receive(end)
        const manual = scenario.endsWith('manual')
        if (manual)
          await fs.writeFile(part.path, new TextEncoder().encode(savedCode))
        peer.receive(created)
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(manual ? savedCode : typed)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('fresh retry')) {
        const nested = scenario.includes('nested file')
        const restore = scenario.endsWith('manual restore')
        const manual = scenario.endsWith('manual save')
        const file = nested ? 'parts/jaw.kcl' : mainFile.name
        const target = fs.join(path, file)
        if (nested) {
          await fs.mkdir(fs.join(path, 'parts'), { recursive: true })
          await fs.writeFile(target, new TextEncoder().encode(initialCode))
        }
        const first = edit(initialCode, savedCode, file)
        const second = edit(initialCode, typed, file)
        if (nested) {
          for (const change of [first, second]) {
            const result = change.tool_output.result
            result.zookeeper_edit_patch.changed_files[0].path = 'parts\\jaw.kcl'
            if (!scenario.endsWith('mixed separators')) {
              result.outputs = { ['parts\\jaw.kcl']: result.outputs[file] }
            }
          }
        }
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        peer.receive(request)
        finishWrites.resolve(undefined)
        peer.receive(first)
        await controller.waitForProjectEdits()
        expect(await readTextFile(operations, target)).toBe(savedCode)
        const fail = vi
          .spyOn(projectOperations, 'applyEdits')
          .mockRejectedValueOnce(new Error('Could not save this edit'))
        peer.receive(second)
        await controller.waitForProjectEdits()
        expect(fail).toHaveBeenCalledOnce()
        peer.receive(end)
        const version = restore
          ? initialCode
          : manual
            ? 'width = 13\n'
            : savedCode
        if (restore || manual)
          await fs.writeFile(target, new TextEncoder().encode(version))
        peer.receive(second)
        await controller.waitForProjectEdits()
        expect(await readTextFile(operations, target)).toBe(
          manual || restore ? version : typed
        )
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('recovered baseline')) {
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        const first = { ...request, project_id: 'local:' + path }
        const firstEdit = edit(initialCode, savedCode, part.name)
        peer.receive(first)
        peer.receive(firstEdit)
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(savedCode)
        const manual = 'width = 12\n'
        const later = edit(manual, typed, part.name)
        later.tool_output.result.zookeeper_edit_patch.run_id =
          crypto.randomUUID()
        const between = scenario.includes('across prompts')
          ? [end, secondRequest]
          : []
        const savedAgain = scenario.endsWith('saved again')
        await fs.writeFile(
          part.path,
          new TextEncoder().encode(savedAgain ? savedCode : manual)
        )
        peer.closeWithCode(1006)
        controller.reconnect()
        peer = await vi.waitUntil(() => ControllableSetupWebSocket.instances[2])
        peer.open()
        await vi.waitUntil(() =>
          peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [first, firstEdit, ...between, later, end].map(
              encodeReplayMessage
            ),
          },
        })
        peer.receive(between.length ? secondRequest : first)
        peer.receive(later)
        peer.receive(end)
        finishWrites.resolve(undefined)
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(savedAgain ? savedCode : typed)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('fresh recovered creation')) {
        const created = edit('', savedCode, part.name)
        Object.assign(
          created.tool_output.result.zookeeper_edit_patch.changed_files[0],
          {
            status: 'created',
            contents: savedCode,
          }
        )
        const modified = edit(savedCode, typed, part.name)
        const manual = scenario.endsWith('manual save')
        if (scenario.endsWith('already present'))
          await fs.writeFile(part.path, new TextEncoder().encode(savedCode))
        else if (!manual) await fs.rm(part.path)
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [request, created, modified, end].map(
              encodeReplayMessage
            ),
          },
        })
        const setup = async () => {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        const late = scenario.endsWith('after setup')
        if (late) await setup()
        peer.receive(request)
        finishWrites.resolve(undefined)
        const changes = [created, modified]
        if (scenario.includes('reversed')) changes.reverse()
        for (const change of changes) {
          peer.receive(change)
          if (late) await controller.waitForProjectEdits()
        }
        peer.receive(end)
        if (!late) await setup()
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(manual ? initialCode : typed)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('fresh saved file')) {
        const change = edit(initialCode, savedCode, part.name)
        const { result } = change.tool_output
        const file = result.zookeeper_edit_patch.changed_files[0]
        if (scenario.endsWith('deleted')) {
          Object.assign(file, {
            status: 'deleted',
            previous_contents: initialCode,
          })
          result.outputs = {}
        }
        if (scenario.endsWith('created'))
          Object.assign(file, { status: 'created', contents: savedCode })
        if (scenario.endsWith('missing diff')) file.diff = ''
        await fs.writeFile(part.path, new TextEncoder().encode(typed))
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [request, change, end].map(encodeReplayMessage),
          },
        })
        const setup = async () => {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        const late = scenario.endsWith('after setup')
        if (late) await setup()
        peer.receive(request)
        peer.receive(change)
        peer.receive(end)
        if (!late) await setup()
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(typed)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('live text in paged history')) {
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [request, end].map(encodeReplayMessage),
            next_cursor: 'many-more-pages',
          },
        })
        const setup = async () => {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        const early = scenario.endsWith('before setup')
        if (!early) await setup()
        peer.receive(secondRequest)
        peer.receive({ delta: { delta: 'Checking the jaw.' } })
        if (early) await setup()
        const { conversation, awaitingResponse, replayPageRequestId } =
          controller.actor.getSnapshot().context
        expect(conversation?.exchanges.at(-1)).toMatchObject({
          request: secondRequest,
          deltasAggregated: 'Checking the jaw.',
        })
        expect(awaitingResponse).toBe(true)
        expect(replayPageRequestId).toBeUndefined()
        if (scenario.endsWith('cancel')) {
          controller.cancel()
          expect(send).toHaveBeenCalledWith(
            JSON.stringify({ type: 'system', command: 'cancel' })
          )
        }
        peer.receive(end)
        expect(controller.actor.getSnapshot().context.awaitingResponse).toBe(
          false
        )
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('fresh local prompt')) {
        const foundOnReconnect = scenario.includes('stale on reconnect')
        const stale = scenario.includes('completion stale') && !foundOnReconnect
        const oldEnd = {
          end_of_stream: {
            id: crypto.randomUUID(),
            whole_response: 'Earlier answer.',
          },
        }
        const olderPage = scenario.includes('older page')
        const prior = stale && !olderPage ? oldEnd : end
        const unidentified =
          scenario.endsWith('missing name') ||
          scenario.endsWith('other project')
        const replayed = scenario.includes('without a prompt ID')
          ? {
              type: 'user',
              content: KCL_MIGRATION_PROMPT,
              ...(scenario.includes('or project ID')
                ? {}
                : { project_id: 'local:' + path }),
              project_name: scenario.endsWith('missing name')
                ? undefined
                : unidentified
                  ? 'local:other'
                  : 'local:bracket',
              active_file: 'main.kcl',
            }
          : undefined
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [request, prior, ...(replayed ? [replayed] : [])].map(
              encodeReplayMessage
            ),
            next_cursor: 'unavailable',
          },
        })
        if (replayed) {
          peer.receive(secondEdit)
          peer.receive(end)
        }
        finishSetup()
        if (!replayed) {
          await vi.waitUntil(() =>
            controller.actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
          )
          controller.sendOrQueue('Update this file', undefined, [])
          await vi.waitUntil(() => originalId)
        }
        const current = replayed ?? {
          ...secondRequest,
          content: 'Update this file',
          correlation_id: originalId,
        }
        activeProject.value = undefined
        const repeated = scenario.includes('repeated prompt')
        const manual = scenario.endsWith('manual save')
        if (scenario.includes('no diff')) {
          expect(sentPrompts[0].mainFile).toBe(initialCode)
          secondEdit.tool_output.result.zookeeper_edit_patch.changed_files[0].diff =
            ''
          if (manual) await operations.writeFile(mainFile.path, savedCode)
        }
        if (
          scenario.endsWith('echo') ||
          (repeated && !scenario.endsWith('anonymous'))
        )
          peer.receive(current)
        if (scenario.includes('mixed'))
          peer.receive(edit(initialCode, savedCode))
        if (!replayed) peer.receive(secondEdit)
        const long = scenario.includes('long history')
        const cancel = scenario.endsWith('cancel')
        if (!long) peer.receive(end)
        const request_id = await vi.waitUntil(
          () => controller.actor.getSnapshot().context.replayPageRequestId
        )
        expect(writes).toBe(0)
        if (long) {
          if (cancel) controller.cancel()
          const duplicate = scenario.includes('trailing duplicate') || repeated
          if (stale && !scenario.endsWith('after lookup')) peer.receive(oldEnd)
          if (duplicate) {
            peer.receive(end)
            if (scenario.endsWith('late activity'))
              peer.receive({
                activity: { kind: 'commentary', text: 'Complete.' },
              })
            peer.receive(repeated ? current : secondEdit)
            if (repeated && !cancel) {
              activeProject.value = originalProject
              controller.sendOrQueue('Check the new file', undefined, [])
            }
          }
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: [
                ...(scenario.endsWith('partial')
                  ? []
                  : [{ ...request, correlation_id: 'older' }]),
                olderPage ? oldEnd : end,
              ].map(encodeReplayMessage),
              next_cursor: scenario.endsWith('partial')
                ? 'previous-prompt'
                : 'many-more-pages',
            },
          })
          if (scenario.endsWith('partial')) {
            const pageRequest =
              controller.actor.getSnapshot().context.replayPageRequestId
            expect(pageRequest).toBeTruthy()
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                request_id: pageRequest,
                messages: [
                  encodeReplayMessage({ ...request, correlation_id: 'older' }),
                ],
                next_cursor: 'many-more-pages',
              },
            })
          }
          if (stale) {
            if (scenario.endsWith('after lookup')) peer.receive(oldEnd)
            const { awaitingResponse, waitingForPrompt, ws } =
              controller.actor.getSnapshot().context
            expect(ws).toBe(peer)
            expect(awaitingResponse).toBe(true)
            expect(
              waitingForPrompt?.some(
                (frame) =>
                  'response' in frame && 'end_of_stream' in frame.response
              )
            ).toBe(false)
            expect(ControllableSetupWebSocket.instances).toHaveLength(1)
          }
          expect(
            controller.actor.getSnapshot().context.replayPageRequestId
          ).toBeUndefined()
          expect(writes).toBe(0)
          if (scenario.includes('progress')) {
            const activity = {
              activity: { kind: 'commentary', text: 'Almost done.' },
            }
            peer.receive({ delta: { delta: 'Checking dimensions.' } })
            peer.receive(activity)
            const { conversation, awaitingResponse } =
              controller.actor.getSnapshot().context
            expect(awaitingResponse).toBe(true)
            expect(conversation?.exchanges.at(-1)?.deltasAggregated).toBe(
              'Checking dimensions.'
            )
            expect(conversation?.exchanges.at(-1)?.responses).toContainEqual(
              activity
            )
            expect(writes).toBe(0)
          }
          if (!replayed && !duplicate)
            peer.receive(foundOnReconnect ? oldEnd : end)
        } else if (scenario.endsWith('timeout'))
          controller.actor.send({
            type: ZookeeperManagerTransitions.ReplayPageTimeout,
            requestId: request_id,
          })
        else
          peer.receive({
            replay_page_error: {
              request_id,
              code: 'load_failed',
              detail: 'History unavailable',
            },
          })
        peer = await vi.waitUntil(() => ControllableSetupWebSocket.instances[1])
        peer.open()
        await vi.waitUntil(() =>
          peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        const unconfirmed = scenario.endsWith('unconfirmed')
        const repeatedBatch = scenario.includes('repeated batch')
        const newerPage = scenario.includes('newer page')
        const split = scenario.endsWith('split')
        const delayedEnd = scenario.includes('delayed completion')
        const latest = { ...secondRequest, correlation_id: 'newer-page' }
        const confirmed = [
          request,
          foundOnReconnect ? oldEnd : prior,
          current,
          ...(unconfirmed ? [] : [secondEdit]),
          ...(delayedEnd ? [] : [end]),
        ]
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: (delayedEnd && split
              ? [secondEdit]
              : newerPage
                ? [...(split ? [secondEdit, end] : []), latest, end]
                : confirmed
            ).map(encodeReplayMessage),
            next_cursor: 'unavailable',
          },
        })
        if (repeatedBatch) {
          peer.receive(secondEdit)
          peer.receive(end)
        }
        finishSetup()
        await vi.waitFor(() =>
          expect(controller.actor.getSnapshot().context.ws).toBe(peer)
        )
        if (repeatedBatch) {
          const queued = scenario.includes('queued')
          if (queued) {
            activeProject.value = originalProject
            controller.sendOrQueue('Check the new file', undefined, [])
          }
          const request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          if (scenario.includes('timeout'))
            controller.actor.send({
              type: ZookeeperManagerTransitions.ReplayPageTimeout,
              requestId: request_id,
            })
          else
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                request_id,
                messages: [{ ...request, correlation_id: 'older' }, end].map(
                  encodeReplayMessage
                ),
                next_cursor: 'older-again',
              },
            })
          expect(
            controller.actor.getSnapshot().context.waitingForPrompt
          ).toBeUndefined()
          expect(ControllableSetupWebSocket.instances).toHaveLength(2)
          if (queued) {
            await vi.waitUntil(() =>
              peer.sentPayloads.some(
                (value: unknown) =>
                  value instanceof Uint8Array &&
                  isMlCopilotUserRequest(decode(value))
              )
            )
            peer.receive(end)
          }
        }
        if (newerPage || split) {
          const request_id =
            controller.actor.getSnapshot().context.replayPageRequestId
          expect(request_id).toBeTruthy()
          expect(writes).toBe(0)
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: (split ? confirmed.slice(0, 3) : confirmed).map(
                encodeReplayMessage
              ),
              next_cursor: 'more-unrelated-history',
            },
          })
        }
        await controller.waitForProjectEdits()
        if (foundOnReconnect) {
          const state = controller.actor.getSnapshot()
          expect(
            state.context.conversation?.exchanges.at(-1)?.responses
          ).not.toContainEqual(oldEnd)
          expect(
            state.matches(ZookeeperManagerStates.WaitForContinueCheck)
          ).toBe(true)
          peer.receive(end)
        }
        if (delayedEnd) {
          await vi.waitUntil(() =>
            controller.actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
          )
          expect(peer.sentPayloads).not.toContain(
            JSON.stringify({ type: 'system', command: 'continue' })
          )
          expect(
            controller.actor
              .getSnapshot()
              .context.conversation?.exchanges.at(-1)
              ?.responses.at(-1)
          ).toEqual(end)
        }
        expect(
          controller.actor.getSnapshot().context.replayPageRequestId
        ).toBeUndefined()
        const canSave = !unconfirmed && !unidentified
        expect(writes).toBe(canSave ? 1 : 0)
        expect(await readTextFile(operations, mainFile.path)).toBe(
          manual ? savedCode : canSave ? typed : initialCode
        )
        if (repeated && !cancel) {
          await vi.waitUntil(() =>
            peer.sentPayloads.some((value: unknown) => {
              if (!(value instanceof Uint8Array)) return false
              const message = decode(value)
              return (
                isMlCopilotUserRequest(message) &&
                message.content === 'Check the new file'
              )
            })
          )
          peer.receive(end)
        }
        if (cancel) {
          expect(send).toHaveBeenCalledWith(
            JSON.stringify({ type: 'system', command: 'cancel' })
          )
          expect(peer.sentPayloads).not.toContain(
            JSON.stringify({ type: 'system', command: 'continue' })
          )
        }
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('first edit after new prompt')) {
        const earlier = {
          ...request,
          project_id: 'local:other',
          correlation_id: 'other',
        }
        const foreign = edit(initialCode, savedCode)
        const prior = {
          end_of_stream: {
            completed_at: '2026-03-10T09:00:00Z',
            whole_response: 'Earlier reply.',
          },
        }
        const answer = {
          end_of_stream: {
            id: crypto.randomUUID(),
            completed_at: scenario.endsWith('timestamped')
              ? '2026-03-10T09:10:00Z'
              : undefined,
            whole_response: 'Done.',
          },
        }
        const local = scenario.includes('with local edit')
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [request, prior].map(encodeReplayMessage),
            next_cursor: 'other-project',
          },
        })
        const setup = async () => {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        const split = scenario.endsWith('split')
        const before =
          scenario.endsWith('before setup') || scenario.endsWith('timestamped')
        if (!split && !before) await setup()
        if (!scenario.endsWith('timestamped')) {
          peer.receive(request)
          peer.receive(prior)
        }
        const active = fresh
          ? secondRequest
          : { ...secondRequest, correlation_id: originalId }
        peer.receive(active)
        if (split) await setup()
        if (!fresh && split) expect(controller.hasPendingWork.peek()).toBe(true)
        peer.receive(foreign)
        if (local) peer.receive(secondEdit)
        peer.receive(answer)
        if (before) await setup()
        finishWrites.resolve(undefined)
        await controller.waitForProjectEdits()
        expect(writes).toBe(0)
        const request_id =
          controller.actor.getSnapshot().context.replayPageRequestId
        expect(request_id).toBeTruthy()
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            request_id,
            messages: [earlier, foreign, end].map(encodeReplayMessage),
          },
        })
        await controller.waitForProjectEdits()
        expect(writes).toBe(local ? 1 : 0)
        expect(await readTextFile(operations, mainFile.path)).toBe(
          local ? typed : initialCode
        )
        expect(
          controller.actor.getSnapshot().context.conversation?.exchanges.at(-1)
            ?.request
        ).toMatchObject(active)
        expect(
          controller.actor
            .getSnapshot()
            .context.conversation?.exchanges.at(-1)
            ?.responses.at(-1)
        ).toEqual(answer)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('failed live write after completion')) {
        const change = edit(initialCode, savedCode)
        const active = { ...request, project_id: 'local:' + path }
        peer.receive(active)
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        finishWrites.resolve(undefined)
        document.dispatch({ changes: { from: 0, insert: '// typing\n' } })
        expect(saving.state(document).peek().dirty).toBe(true)
        peer.receive(change)
        await controller.waitForProjectEdits()
        expect(writes).toBe(0)
        saving.adopt(document, document.contents.peek())
        const superseded = scenario.endsWith('superseded')
        const other = scenario.endsWith('other file')
        if (superseded || other) {
          peer.receive(
            edit(initialCode, typed, other ? part.name : mainFile.name)
          )
          await controller.waitForProjectEdits()
        }
        peer.receive(end)
        const next = scenario.endsWith('after new user')
        if (next) peer.receive(secondRequest)
        if (scenario.endsWith('with echo')) peer.receive(active)
        peer.receive(change)
        await controller.waitForProjectEdits()
        peer.receive(change)
        if (next) peer.receive(end)
        await controller.waitForProjectEdits()
        expect(await readTextFile(operations, mainFile.path)).toBe(
          superseded ? typed : savedCode
        )
        if (other) expect(await readTextFile(operations, part.path)).toBe(typed)
        expect(writes).toBe(other ? 2 : 1)
        expect(
          controller.actor
            .getSnapshot()
            .context.conversation?.exchanges[0]?.responses.at(-1)
        ).toEqual(end)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('failed replay on same socket')) {
        const change = edit(initialCode, savedCode)
        const original = { ...request, project_id: 'local:' + path }
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [original, change, end].map(encodeReplayMessage),
          },
        })
        finishSetup()
        await vi.waitUntil(() =>
          controller.actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
        )
        document.dispatch({ changes: { from: 0, insert: '// typing\n' } })
        expect(saving.state(document).peek().dirty).toBe(true)
        peer.receive(original)
        peer.receive(change)
        await controller.waitForProjectEdits()
        expect(writes).toBe(0)
        expect(await readTextFile(operations, mainFile.path)).toBe(initialCode)
        saving.adopt(document, document.contents.peek())
        peer.receive(change)
        await controller.waitForProjectEdits()
        expect(writes).toBe(1)
        expect(await readTextFile(operations, mainFile.path)).toBe(savedCode)
        peer.receive(change)
        peer.receive(end)
        await controller.waitForProjectEdits()
        expect(writes).toBe(1)
        return
      }
      if (scenario.includes('superseded edit')) {
        const foreign = scenario.includes('other project')
        const manual = scenario.endsWith('manual save')
        const multiple = scenario.endsWith('multiple files')
        const deleted = scenario.endsWith('deleted file')
        const original = { ...request, project_id: 'local:' + path }
        const older = edit(
          initialCode,
          savedCode,
          deleted ? part.name : mainFile.name
        )
        if (multiple) {
          const extra = edit(initialCode, savedCode, part.name).tool_output
            .result
          Object.assign(older.tool_output.result.outputs, extra.outputs)
          older.tool_output.result.zookeeper_edit_patch.changed_files.push(
            ...extra.zookeeper_edit_patch.changed_files
          )
        }
        const newer = edit(
          savedCode,
          typed,
          deleted ? part.name : mainFile.name
        )
        if (deleted) {
          newer.tool_output.result.zookeeper_edit_patch.changed_files[0].status =
            'deleted'
          await fs.rm(part.path)
        } else if (!foreign || manual)
          await fs.writeFile(mainFile.path, new TextEncoder().encode(typed))
        const between =
          foreign || scenario.endsWith('different prompt')
            ? [
                end,
                {
                  ...secondRequest,
                  project_id: foreign ? 'local:other' : original.project_id,
                },
              ]
            : []
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [
              original,
              older,
              ...between,
              newer,
              ...(scenario.includes('unfinished') ? [] : [end]),
            ].map(encodeReplayMessage),
          },
        })
        const setup = async () => {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        if (scenario.endsWith('after setup')) await setup()
        if (!scenario.includes('anonymous')) peer.receive(original)
        peer.receive(older)
        peer.receive(end)
        if (!scenario.endsWith('after setup')) await setup()
        await controller.waitForProjectEdits()
        expect(writes).toBe(multiple || foreign ? 1 : 0)
        if (deleted) expect(fs.peekText(part.path)).toBeUndefined()
        if (!deleted)
          expect(await readTextFile(operations, mainFile.path)).toBe(
            foreign && !manual ? savedCode : typed
          )
        if (multiple)
          expect(await readTextFile(operations, part.path)).toBe(savedCode)
        return
      }
      if (
        scenario.includes('settled replay edits') ||
        scenario.includes('unfinished replay edits')
      ) {
        const unfinished = scenario.includes('unfinished')
        const resume = scenario.includes('after resume')
        const active = resume
          ? {
              ...request,
              correlation_id: originalId,
              project_id: 'local:' + path,
            }
          : request
        const sameFile = scenario.includes('same file')
        const pending = scenario.includes('pending')
        const changes = [
          edit(initialCode, savedCode),
          edit(initialCode, typed, sameFile ? mainFile.name : part.name),
        ]
        if (scenario.includes('three'))
          changes.splice(1, 0, edit(savedCode, 'cubeCount = 4\n'))
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [active, ...changes, ...(unfinished ? [] : [end])].map(
              encodeReplayMessage
            ),
          },
        })
        const setup = async () => {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
          if (resume)
            await vi.waitUntil(
              () => controller.actor.getSnapshot().context.awaitingResponse
            )
        }
        if (!unfinished) await setup()
        finishWrites.resolve(undefined)
        if (scenario.endsWith('reversed')) changes.reverse()
        if (!scenario.includes('anonymous')) peer.receive(active)
        for (const change of changes) {
          peer.receive(change)
          if (scenario.includes('split') && change === changes[0]) await setup()
          if (!pending) await controller.waitForProjectEdits()
        }
        peer.receive(end)
        if (unfinished && !scenario.includes('split')) await setup()
        await controller.waitForProjectEdits()
        expect(await readTextFile(operations, mainFile.path)).toBe(
          sameFile ? typed : savedCode
        )
        expect(await readTextFile(operations, part.path)).toBe(
          sameFile ? initialCode : typed
        )
        expect(writes).toBe(sameFile ? 1 : 2)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('queued history')) {
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [secondRequest, end].map(encodeReplayMessage),
            next_cursor: 'first',
          },
        })
        finishSetup()
        await vi.waitUntil(() =>
          controller.actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
        )
        const text = 'Add one more cube'
        const encoding = scenario.endsWith('during encoding')
        const bytes = Promise.withResolvers<ArrayBuffer>()
        const file = new File(['abc'], 'notes.txt')
        const read = vi
          .spyOn(file, 'arrayBuffer')
          .mockReturnValue(bytes.promise)
        if (encoding) {
          controller.sendOrQueue(text, undefined, [file])
          await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
        }
        const change = edit(initialCode, savedCode)
        peer.receive(change)
        const request_id = await vi.waitUntil(
          () => controller.actor.getSnapshot().context.replayPageRequestId
        )
        if (!encoding) controller.sendOrQueue(text, undefined, [file])
        bytes.resolve(new ArrayBuffer(3))
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(sentPrompts).toEqual([])
        if (!encoding) expect(read).not.toHaveBeenCalled()
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            request_id,
            messages: [request, change, end].map(encodeReplayMessage),
          },
        })
        await expect
          .poll(() => sentPrompts)
          .toEqual([{ text, mainFile: savedCode }])
        expect(writes).toBe(1)
        return
      }
      if (scenario.includes('duplicate after completion')) {
        const active = { ...request, project_id: 'local:' + path }
        const old = edit(initialCode, savedCode)
        const current = edit(savedCode, typed)
        const next = scenario.includes('after new user')
        const events = [
          ...(scenario.includes('without prompt') ? [] : [active]),
          old,
          current,
          end,
          ...(next ? [secondRequest] : []),
          ...(scenario.includes('with echo') ? [active] : []),
          old,
        ]
        const cut = scenario.includes('before first')
          ? 1
          : scenario.includes('before last')
            ? 2
            : scenario.includes('split')
              ? 4
              : events.length
        if (scenario.includes('without prompt')) {
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              messages: [encodeReplayMessage(active)],
            },
          })
        }
        const pending = scenario.includes('pending')
        if (!pending) finishWrites.resolve(undefined)
        for (const event of events.slice(0, cut)) peer.receive(event)
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        if (!pending) await controller.waitForProjectEdits()
        for (const event of events.slice(cut)) peer.receive(event)
        if (next) peer.receive(end)
        finishWrites.resolve(undefined)
        await controller.waitForProjectEdits()
        const { conversation } = controller.actor.getSnapshot().context
        expect(await readTextFile(operations, mainFile.path)).toBe(typed)
        expect(writes).toBe(2)
        expect(conversation?.exchanges.at(-1)?.responses.at(-1)).toEqual(end)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('delayed edit after duplicate completion')) {
        const local = scenario.endsWith('local')
        const earlier = {
          ...request,
          project_id: local ? 'local:' + path : 'local:other',
        }
        const foreign = edit(initialCode, savedCode)
        const completed = {
          end_of_stream: {
            id: crypto.randomUUID(),
            whole_response: 'No changes.',
          },
        }
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [secondRequest, completed].map(encodeReplayMessage),
            next_cursor: 'earlier',
          },
        })
        const setup = async () => {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        const split = scenario.endsWith('split')
        const before = scenario.endsWith('before setup')
        if (!split && !before) await setup()
        if (scenario.endsWith('during lookup'))
          controller.actor.send({
            type: ZookeeperManagerTransitions.ReplayPageFetch,
          })
        if (scenario.endsWith('with echo')) peer.receive(secondRequest)
        peer.receive(completed)
        if (split) await setup()
        peer.receive(foreign)
        if (before) await setup()
        await controller.waitForProjectEdits()
        expect(writes).toBe(0)
        if (scenario.includes('intermediate page')) {
          const exhausted = scenario.endsWith('exhausted')
          for (let i = 0; i < (exhausted ? 2 : 1); i++) {
            const request_id =
              controller.actor.getSnapshot().context.replayPageRequestId
            expect(request_id).toBeTruthy()
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                request_id,
                messages: [
                  { ...request, correlation_id: crypto.randomUUID() },
                  end,
                ].map(encodeReplayMessage),
                next_cursor: 'much-older-' + i,
              },
            })
          }
          if (exhausted) {
            expect(controller.hasPendingWork.peek()).toBe(false)
            expect(writes).toBe(0)
            return
          }
        }
        const request_id =
          controller.actor.getSnapshot().context.replayPageRequestId
        expect(request_id).toBeTruthy()
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            request_id,
            messages: [earlier, foreign, end].map(encodeReplayMessage),
            next_cursor: scenario.includes('intermediate page')
              ? 'more-older-pages'
              : undefined,
          },
        })
        await controller.waitForProjectEdits()
        expect(writes).toBe(local ? 1 : 0)
        expect(await readTextFile(operations, mainFile.path)).toBe(
          local ? savedCode : initialCode
        )
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('stale prompt on older page')) {
        const earlier = { ...request, project_id: 'local:' + path }
        const old = edit(initialCode, savedCode)
        const latest = edit(savedCode, typed)
        latest.tool_output.result.zookeeper_edit_patch.run_id =
          crypto.randomUUID()
        await fs.writeFile(mainFile.path, new TextEncoder().encode(typed))
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [secondRequest, latest, end].map(encodeReplayMessage),
            next_cursor: 'previous',
          },
        })
        const setup = async () => {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        const during = scenario.endsWith('during lookup')
        const later = scenario.endsWith('after setup') || during
        if (later) await setup()
        if (during)
          controller.actor.send({
            type: ZookeeperManagerTransitions.ReplayPageFetch,
          })
        const split = scenario.endsWith('split')
        peer.receive(earlier)
        if (split) await setup()
        peer.receive(old)
        peer.receive(end)
        if (!later && !split) await setup()
        await controller.waitForProjectEdits()
        expect(writes).toBe(0)
        const request_id = await vi.waitUntil(
          () => controller.actor.getSnapshot().context.replayPageRequestId
        )
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            request_id,
            messages: [earlier, old, end].map(encodeReplayMessage),
          },
        })
        await controller.waitForProjectEdits()
        expect(writes).toBe(0)
        expect(await readTextFile(operations, mainFile.path)).toBe(typed)
        const { conversation } = controller.actor.getSnapshot().context
        expect(conversation?.exchanges.map(({ request }) => request)).toEqual([
          earlier,
          secondRequest,
        ])
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (
        scenario.includes('answered during setup') ||
        scenario.includes('mixed project edits')
      ) {
        const mixed = scenario.includes('mixed project edits')
        const afterResume = scenario.includes('after resume')
        const split = scenario.includes('split')
        const reverse = scenario.includes('reverse')
        const withEdit = mixed || scenario.includes('new run')
        const older = { ...request, project_id: 'local:other' }
        const active = {
          ...secondRequest,
          correlation_id: originalId,
          project_id: 'local:' + path,
        }
        const foreign = edit(initialCode, 'foreign = 42\n')
        foreign.tool_output.result.zookeeper_edit_patch.run_id =
          crypto.randomUUID()
        const identical = scenario.includes('identical text')
        const previous = {
          end_of_stream: {
            id: identical ? undefined : crypto.randomUUID(),
            whole_response: 'Older result.',
          },
        }
        const answer = identical
          ? previous
          : {
              end_of_stream: {
                id: scenario.includes('distinct text')
                  ? undefined
                  : crypto.randomUUID(),
                whole_response: 'Current result.',
              },
            }
        const current = edit(initialCode, typed)
        const initial = scenario.includes('known current run')
          ? [edit(initialCode, savedCode)]
          : []
        const records = [older, foreign, previous, active, ...initial]
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: (paged ? [active, ...initial] : records).map(
              encodeReplayMessage
            ),
            next_cursor: paged ? 'older' : undefined,
          },
        })
        const setup = async () => {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        if (afterResume) {
          await setup()
          await vi.waitUntil(
            () => controller.actor.getSnapshot().context.awaitingResponse
          )
        }
        if (!mixed) peer.receive(older)
        if (identical) peer.receive({ delta: { delta: 'Older result.' } })
        if (scenario.includes('with echo')) peer.receive(active)
        if (scenario.includes('after old edit') || reverse)
          peer.receive(foreign)
        if (withEdit) peer.receive(current)
        if (split) await setup()
        if (mixed && !reverse) {
          if (scenario.includes('old run'))
            foreign.tool_output.result.outputs[mainFile.name] = 'foreign = 43\n'
          peer.receive(foreign)
        }
        peer.receive(answer)
        if (!afterResume && !split) await setup()
        if (paged) {
          const request_id =
            controller.actor.getSnapshot().context.replayPageRequestId
          expect(request_id).toBeTruthy()
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: records.slice(0, 3).map(encodeReplayMessage),
            },
          })
        }
        finishWrites.resolve(undefined)
        await controller.waitForProjectEdits()
        const { conversation } = controller.actor.getSnapshot().context
        expect(conversation?.exchanges).toHaveLength(2)
        expect(conversation?.exchanges.at(-1)?.responses.at(-1)).toEqual(answer)
        expect(await readTextFile(operations, mainFile.path)).toBe(
          withEdit ? typed : initialCode
        )
        expect(writes).toBe(withEdit ? 1 : 0)
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.endsWith('after resume')) {
        const history = scenario.includes('history')
        const firstEdit = scenario.includes('first edit')
        const original = {
          ...request,
          correlation_id: originalId,
          project_id: 'local:' + path,
        }
        const old = edit(initialCode, savedCode)
        finishWrites.resolve(undefined)
        if (!firstEdit) {
          peer.receive(old)
          await controller.waitForProjectEdits()
          expect(writes).toBe(1)
        }
        peer.closeWithCode(1006)
        controller.reconnect()
        peer = await vi.waitUntil(() => ControllableSetupWebSocket.instances[1])
        peer.open()
        await vi.waitUntil(() =>
          peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        const staleEcho = scenario.includes('stale echo')
        const previous = { ...request, project_id: 'local:other' }
        const lateEcho = scenario.includes('late stale echo')
        const completionOnly = scenario.includes('before completion')
        const foreignEdit = scenario.includes('foreign edit')
        const oldCompletion = scenario.includes('old completion')
        const identical = scenario.includes('identical')
        const previousEnd = identical
          ? end
          : {
              end_of_stream: {
                id: crypto.randomUUID(),
                whole_response: 'Earlier reply.',
              },
            }
        const earlier = edit(initialCode, 'foreign = 42\n')
        earlier.tool_output.result.zookeeper_edit_patch.run_id =
          crypto.randomUUID()
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [
              ...(staleEcho
                ? [previous, ...(foreignEdit ? [earlier] : []), previousEnd]
                : []),
              original,
              ...(firstEdit ? [] : [old]),
            ].map(encodeReplayMessage),
            next_cursor: history ? 'unrelated' : undefined,
          },
        })
        if (staleEcho && !lateEcho) peer.receive(previous)
        finishSetup()
        await vi.waitUntil(
          () => controller.actor.getSnapshot().context.awaitingResponse
        )
        const afterProgress = scenario.includes('after progress')
        if (afterProgress) {
          peer.receive(edit(savedCode, typed))
          await controller.waitForProjectEdits()
        }
        if (lateEcho) peer.receive(previous)
        if (foreignEdit || oldCompletion) {
          if (foreignEdit) peer.receive(earlier)
          peer.receive(previousEnd)
          await controller.waitForProjectEdits()
          expect(writes).toBe(afterProgress ? 2 : 1)
          expect(controller.actor.getSnapshot().context.awaitingResponse).toBe(
            true
          )
        }
        if (completionOnly) {
          if (identical)
            peer.receive(
              scenario.includes('activity')
                ? { activity: { kind: 'commentary', text: 'Checking' } }
                : scenario.includes('reasoning')
                  ? { reasoning: { type: 'text', content: 'Checking' } }
                  : { delta: { delta: 'Updated.' } }
            )
          const queued = scenario.includes('and queue')
          if (queued) controller.sendOrQueue('Check my reply', undefined, [])
          peer.receive(end)
          if (queued) {
            await vi.waitUntil(() =>
              peer.sentPayloads.some(
                (value: unknown) =>
                  value instanceof Uint8Array &&
                  isMlCopilotUserRequest(decode(value))
              )
            )
            peer.receive(end)
          }
          expect(controller.hasPendingWork.peek()).toBe(false)
          expect(writes).toBe(1)
          return
        }
        if (scenario.includes('failed history')) {
          controller.actor.send({
            type: ZookeeperManagerTransitions.ReplayPageFetch,
          })
          const request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          peer.receive({
            replay_page_error: {
              request_id,
              code: 'load_failed',
              detail: 'History unavailable',
            },
          })
          expect(
            controller.actor.getSnapshot().context.replayPageError
          ).toBeTruthy()
        }
        if (scenario.includes('older run')) {
          const delayed = edit(initialCode, typed)
          delayed.tool_output.result.zookeeper_edit_patch.run_id =
            crypto.randomUUID()
          peer.receive(delayed)
          peer.receive(end)
          const request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          expect(writes).toBe(1)
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: [
                { ...request, project_id: 'local:other' },
                delayed,
                end,
              ].map(encodeReplayMessage),
            },
          })
          await controller.waitForProjectEdits()
          expect(writes).toBe(1)
          expect(await readTextFile(operations, mainFile.path)).toBe(savedCode)
        }
        const current = edit(firstEdit ? initialCode : savedCode, typed)
        if (scenario.includes('new run'))
          current.tool_output.result.zookeeper_edit_patch.run_id =
            crypto.randomUUID()
        if (!afterProgress) peer.receive(current)
        await controller.waitForProjectEdits()
        expect(await readTextFile(operations, mainFile.path)).toBe(typed)
        expect(
          controller.actor.getSnapshot().context.replayPageRequestId
        ).toBeUndefined()
        const stalePatch = scenario.includes('stale patch')
        peer.receive(
          scenario.includes('new run') && !stalePatch
            ? edit(typed, savedCode)
            : old
        )
        peer.receive(end)
        await controller.waitForProjectEdits()
        expect(writes).toBe(firstEdit ? 2 : 3)
        expect(await readTextFile(operations, mainFile.path)).toBe(
          stalePatch ? typed : savedCode
        )
        expect(controller.hasPendingWork.peek()).toBe(false)
        return
      }
      if (scenario.includes('newer prompt after replay')) {
        const earlier = { ...request, project_id: 'local:' + path }
        const timed = scenario.includes('timestamped')
        const priorEnd = timed
          ? {
              end_of_stream: {
                ...end.end_of_stream,
                completed_at: '2026-03-10T09:00:00Z',
              },
            }
          : end
        const latestEnd = timed
          ? {
              end_of_stream: {
                ...end.end_of_stream,
                completed_at: '2026-03-10T09:10:00Z',
              },
            }
          : end
        const current = {
          ...secondRequest,
          project_id: mismatch ? 'local:other' : 'local:' + path,
        }
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [earlier, priorEnd].map(encodeReplayMessage),
            next_cursor: 'unrelated-history',
          },
        })
        const frames = [
          ...(scenario.includes('without echo') ? [] : [earlier, priorEnd]),
          current,
          edit(initialCode, savedCode),
          latestEnd,
        ]
        const cut = scenario.includes('before user')
          ? 0
          : scenario.includes('after user')
            ? 1
            : scenario.includes('after completion')
              ? 2
              : frames.length
        for (const frame of frames.slice(0, cut)) peer.receive(frame)
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        if (scenario.endsWith('unavailable')) {
          controller.actor.send({
            type: ZookeeperManagerTransitions.ReplayPageFetch,
          })
          const request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          peer.receive({
            replay_page_error: {
              request_id,
              code: 'load_failed',
              detail: 'History unavailable',
            },
          })
          expect(
            controller.actor.getSnapshot().context.replayPageError
          ).toBeTruthy()
        }
        const queued = scenario.includes('queued')
        for (const frame of frames.slice(cut)) {
          peer.receive(frame)
          if (queued && frame === current) {
            expect(controller.hasPendingWork.peek()).toBe(true)
            controller.sendOrQueue('Check the new file', undefined, [])
          }
        }
        // A new prompt and a timestamp don't identify its first edit.
        // Confirm ownership before saving, even across a setup boundary.
        expect(writes).toBe(0)
        if (scenario.endsWith('unavailable')) {
          // A recheck of the newest page confirms this turn when the
          // cursor for earlier messages can't be read.
          peer = await vi.waitUntil(
            () => ControllableSetupWebSocket.instances[2]
          )
          peer.open()
          await vi.waitUntil(() =>
            peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
          )
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              messages: [earlier, priorEnd, ...frames.slice(-3)].map(
                encodeReplayMessage
              ),
              next_cursor: 'unrelated-history',
            },
          })
          finishSetup()
          await vi.waitFor(() =>
            expect(controller.actor.getSnapshot().context.ws).toBe(peer)
          )
        } else {
          const request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: [],
            },
          })
        }
        await controller.waitForProjectEdits()
        if (queued) {
          await vi.waitUntil(() =>
            peer.sentPayloads.some((value: unknown) => {
              if (!(value instanceof Uint8Array)) return false
              const message = decode(value)
              return (
                isMlCopilotUserRequest(message) &&
                message.content === 'Check the new file'
              )
            })
          )
          peer.receive(end)
        }
        const { replayPageRequestId, conversation, awaitingResponse } =
          controller.actor.getSnapshot().context
        expect(replayPageRequestId).toBeUndefined()
        expect(conversation?.exchanges).toHaveLength(queued ? 3 : 2)
        expect(conversation?.exchanges[1]?.request).toMatchObject(current)
        expect(awaitingResponse).toBe(false)
        expect(controller.hasPendingWork.peek()).toBe(false)
        expect(writes).toBe(mismatch ? 0 : 1)
        expect(await readTextFile(operations, mainFile.path)).toBe(
          mismatch ? initialCode : savedCode
        )
        return
      }
      if (scenario.includes('dual replay')) {
        const resumed = scenario.includes('resumed')
        const foreign = scenario.endsWith('foreign first')
        const anonymous = scenario.includes('anonymous')
        const split = scenario.includes('split')
        const noEcho = scenario.includes('no echo') || split
        const first = {
          ...request,
          project_id: foreign ? 'local:other' : 'local:' + path,
        }
        const second = {
          ...secondRequest,
          correlation_id: resumed ? originalId : secondRequest.correlation_id,
          project_id: foreign ? 'local:' + path : 'local:other',
        }
        if (scenario.includes('progress page')) {
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              messages: [
                encodeReplayMessage({
                  reasoning: { type: 'text', content: 'Working' },
                }),
              ],
              next_cursor: 'prompts',
            },
          })
          const delayedReply = () => {
            peer.receive(first)
            peer.receive(end)
          }
          if (scenario.includes('before setup')) delayedReply()
          finishSetup()
          const request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          if (scenario.includes('after setup')) delayedReply()
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: [first, end, second].map(encodeReplayMessage),
            },
          })
          // Only the older prompt was echoed. The new edit belongs to the
          // prompt whose progress appeared on the first page.
          peer.receive(edit(initialCode, typed))
          peer.receive(end)
          await controller.waitForProjectEdits()
          expect(writes).toBe(foreign ? 1 : 0)
          expect(await readTextFile(operations, mainFile.path)).toBe(
            foreign ? typed : initialCode
          )
          const exchanges =
            controller.actor.getSnapshot().context.conversation?.exchanges
          expect(exchanges).toHaveLength(2)
          expect(exchanges?.at(-1)?.request).toMatchObject(second)
          return
        }
        const between = scenario.includes('anonymous three')
          ? [{ ...first, correlation_id: 'middle', content: 'Middle' }, end]
          : []
        // The server starts a new edit run for each user prompt.
        const firstEdit = edit(initialCode, savedCode)
        firstEdit.tool_output.result.zookeeper_edit_patch.run_id =
          crypto.randomUUID()
        const frames = [first, firstEdit, end, ...between, second]
        const boundary =
          between.length || scenario.includes('older')
            ? frames.length - 1
            : paged
              ? 1
              : 0
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: frames.slice(boundary).map(encodeReplayMessage),
            next_cursor: paged ? 'first' : undefined,
          },
        })
        const live = anonymous ? frames.slice(1) : frames
        const delivery = noEcho ? live.slice(0, -1) : live
        const cut = scenario.includes('before user')
          ? 0
          : scenario.includes('after user')
            ? 1
            : scenario.includes('after edit')
              ? 2
              : delivery.length
        for (const frame of delivery.slice(0, cut)) peer.receive(frame)
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        if (resumed)
          await vi.waitUntil(
            () => controller.actor.getSnapshot().context.awaitingResponse
          )
        for (const frame of delivery.slice(cut)) peer.receive(frame)
        const earlyCompletion = scenario.includes('early completion')
        if (earlyCompletion) {
          peer.receive(edit(initialCode, typed))
          peer.receive(end)
        }
        if (scenario.includes('reconnect')) {
          peer.closeWithCode(1006)
          controller.reconnect()
          peer = await vi.waitUntil(
            () => ControllableSetupWebSocket.instances[2]
          )
          peer.open()
          await vi.waitUntil(() =>
            peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
          )
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              messages: [...frames, edit(initialCode, typed), end].map(
                encodeReplayMessage
              ),
            },
          })
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        } else if (paged) {
          let request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          expect(writes).toBe(0)
          if (scenario.includes('two pages')) {
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                request_id,
                messages: [encodeReplayMessage(end)],
                next_cursor: 'earlier',
              },
            })
            request_id = await vi.waitUntil(
              () => controller.actor.getSnapshot().context.replayPageRequestId
            )
            expect(writes).toBe(0)
          }
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: frames
                .slice(
                  0,
                  scenario.includes('two pages') ? boundary - 1 : boundary
                )
                .map(encodeReplayMessage),
            },
          })
        }
        await controller.waitForProjectEdits()
        const { conversation, awaitingResponse } =
          controller.actor.getSnapshot().context
        expect(conversation?.exchanges).toHaveLength(between.length ? 3 : 2)
        expect(conversation?.exchanges.at(-1)?.request).toMatchObject(second)
        if (earlyCompletion) {
          expect(writes).toBe(1)
          expect(await readTextFile(operations, mainFile.path)).toBe(typed)
          expect(conversation?.exchanges.at(-1)?.responses.at(-1)).toEqual(end)
          expect(awaitingResponse).toBe(false)
          expect(controller.hasPendingWork.peek()).toBe(false)
          return
        }
        expect(await readTextFile(operations, mainFile.path)).toBe(
          foreign ? initialCode : savedCode
        )
        expect(conversation?.exchanges.at(-1)?.responses).toEqual([])
        expect(writes).toBe(foreign ? 0 : 1)
        if (!noEcho || resumed) expect(awaitingResponse).toBe(true)
        const lateReply = paged && split && !anonymous
        if (resumed || lateReply) peer.receive(edit(initialCode, typed))
        peer.receive(end)
        if (resumed || lateReply) {
          await controller.waitForProjectEdits()
          expect(writes).toBe(1)
          expect(await readTextFile(operations, mainFile.path)).toBe(
            foreign ? typed : savedCode
          )
        }
        return
      }
      if (scenario.includes('acknowledged')) {
        const original = migration
          ? {
              type: 'user',
              content: KCL_MIGRATION_PROMPT,
              project_name: 'local:bracket',
              active_file: 'main.kcl',
            }
          : {
              ...request,
              project_id: 'local:' + path,
              correlation_id: paged ? originalId : request.correlation_id,
            }
        const old = edit(initialCode, savedCode)
        // A later prompt must use the actual file when the previous
        // prompt failed. A retry in the same run may use its prior output.
        const updated = edit(
          scenario.endsWith('failed write across prompts')
            ? initialCode
            : savedCode,
          typed
        )
        const failed = scenario.includes('failed write')
        const twoFiles = scenario.endsWith('to two files')
        if (twoFiles) {
          const extra = edit(initialCode, savedCode, part.name).tool_output
            .result
          Object.assign(old.tool_output.result.outputs, extra.outputs)
          old.tool_output.result.zookeeper_edit_patch.changed_files.push(
            ...extra.zookeeper_edit_patch.changed_files
          )
        }
        const between = scenario.endsWith('across prompts')
          ? [end, secondRequest]
          : []
        if (between.length)
          updated.tool_output.result.zookeeper_edit_patch.run_id =
            crypto.randomUUID()
        const active = scenario.endsWith('active turn')
        const frames = [original, old, ...between, updated]
        finishWrites.resolve(undefined)
        if (!originalSocket) {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
          peer.receive(original)
        }
        if (failed) {
          document.dispatch({ changes: { from: 0, insert: '// typing\n' } })
          expect(saving.state(document).peek().dirty).toBe(true)
          peer.receive(old)
          await controller.waitForProjectEdits()
          expect(writes).toBe(0)
          saving.adopt(document, document.contents.peek())
        }
        for (const frame of frames.slice(failed ? 2 : 1)) peer.receive(frame)
        if (!active) peer.receive(end)
        if (pendingWrite) await vi.waitUntil(() => writes === 1)
        else {
          await controller.waitForProjectEdits()
          expect(writes).toBe(failed ? 1 : 2)
          expect(await readTextFile(operations, mainFile.path)).toBe(typed)
        }

        peer.closeWithCode(1006)
        controller.reconnect()
        peer = await vi.waitUntil(
          () => ControllableSetupWebSocket.instances[originalSocket ? 1 : 2]
        )
        peer.open()
        await vi.waitUntil(() =>
          peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        const intentional = scenario.endsWith('intentionally')
        const afterSetup = scenario.includes('after setup')
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            next_cursor: paged ? 'prompt' : undefined,
            messages: [
              ...(paged ? [updated] : frames),
              ...(intentional ? [old] : []),
              ...(active ? [] : [end]),
            ].map(encodeReplayMessage),
          },
        })
        if (afterSetup) {
          finishSetup()
          await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
        }
        if (!scenario.includes('without echo')) peer.receive(original)
        const split = scenario.includes('split')
        if (split) {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        if (scenario.includes('reversed')) peer.receive(updated)
        peer.receive(old)
        const freshEdits = scenario.includes('with fresh edits')
        if (freshEdits) {
          peer.receive(edit(typed, initialCode))
          peer.receive(old)
        }
        if (failed && !scenario.includes('without echo')) {
          for (const frame of between) peer.receive(frame)
          peer.receive(updated)
        }
        peer.receive(end)
        if (!afterSetup && !split) finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        if (paged) {
          const request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          expect(writes).toBe(pendingWrite ? 1 : 2)
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: [original, old].map(encodeReplayMessage),
            },
          })
        }
        previous.resolve(undefined)
        await controller.waitForProjectEdits()
        expect(await readTextFile(operations, mainFile.path)).toBe(
          intentional || freshEdits ? savedCode : typed
        )
        if (twoFiles)
          expect(await readTextFile(operations, part.path)).toBe(savedCode)
        expect(writes).toBe(
          freshEdits ? 4 : intentional ? 3 : failed && !twoFiles ? 1 : 2
        )
        return
      }
      if (scenario.includes('retry overlap')) {
        const change = edit(initialCode, savedCode)
        const original = { ...request, project_id: 'local:' + path }
        peer.receive(original)
        peer.receive(change)
        peer.closeWithCode(1006)
        peer = await vi.waitUntil(() => ControllableSetupWebSocket.instances[2])
        peer.open()
        await vi.waitUntil(() =>
          peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        if (scenario.includes('missing prompt')) {
          const warning = vi.spyOn(toast, 'error').mockReturnValue('notice')
          try {
            const current = { ...original, correlation_id: originalId }
            const older = scenario.endsWith('after paging')
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                messages: [encodeReplayMessage(current)],
                next_cursor: older ? 'older' : undefined,
              },
            })
            finishSetup()
            if (older) {
              const request_id = await vi.waitUntil(
                () => controller.actor.getSnapshot().context.replayPageRequestId
              )
              expect(warning).not.toHaveBeenCalled()
              peer.receive({
                replay_page: {
                  conversation_id: conversationId,
                  request_id,
                  messages: [],
                },
              })
            }
            await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
            expect(warning).toHaveBeenCalledWith(
              expect.stringContaining('Could not verify'),
              { id: 'zookeeper-unverified-edits' }
            )
            await vi.waitUntil(
              () => controller.actor.getSnapshot().context.awaitingResponse
            )
            expect(peer.sentPayloads).toContain(
              JSON.stringify({ type: 'system', command: 'continue' })
            )
            expect(writes).toBe(0)
            expect(await readTextFile(operations, mainFile.path)).toBe(
              initialCode
            )
            peer.receive(edit(initialCode, typed))
            peer.receive(end)
            await controller.waitForProjectEdits()
            expect(await readTextFile(operations, mainFile.path)).toBe(typed)
            expect(controller.hasPendingWork.peek()).toBe(false)
          } finally {
            warning.mockRestore()
          }
          return
        }
        const echo = scenario.endsWith('echo')
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: (echo ? [original, change] : [original, change, end]).map(
              encodeReplayMessage
            ),
          },
        })
        if (echo) peer.receive(original)
        peer.receive(change)
        peer.receive(end)
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        finishWrites.resolve(undefined)
        await controller.waitForProjectEdits()
        expect(await readTextFile(operations, mainFile.path)).toBe(savedCode)
        expect(writes).toBe(1)
        return
      }
      if (paged) {
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [encodeReplayMessage({ delta: { delta: 'start' } })],
            next_cursor: 'prompt',
          },
        })
      } else if (scenario !== 'buffered original completion') {
        if (scenario.includes('replay'))
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              messages: [encodeReplayMessage(request)],
            },
          })
        else peer.receive(request)
      }
      if (scenario.endsWith('after setup')) {
        finishSetup()
        await vi.waitUntil(
          () => controller.actor.getSnapshot().context.replayPageRequestId
        )
      }
      if (scenario.includes('known prompt')) peer.receive(request)
      receiveEdit(initialCode, savedCode, peer)
      if (twoPrompts) {
        peer.receive(end)
        peer.receive(secondRequest)
      }
      receiveEdit(initialCode, typed, peer, repeat ? mainFile.name : part.name)
      if (repeat && scenario.endsWith('replay'))
        receiveEdit(initialCode, savedCode, peer)
      if (three) receiveEdit(initialCode, savedCode, peer, cover.name)
      const completed =
        scenario.endsWith('completion') || mismatch || fresh || paged
      if (completed && !delayed) peer.receive(end)
      if (scenario.endsWith('dropped setup')) {
        if (scenario.includes('refreshed'))
          controller.updateAuthToken('refreshed-test-token')
        else peer.closeWithCode(1006)
        peer = await vi.waitUntil(() => ControllableSetupWebSocket.instances[2])
        peer.open()
        await vi.waitUntil(() =>
          peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [
              edit(initialCode, savedCode),
              edit(initialCode, typed, part.name),
              end,
            ].map(encodeReplayMessage),
            next_cursor: 'prompt',
          },
        })
      }
      if (!scenario.endsWith('after setup')) finishSetup()
      await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
      if (!completed) peer.receive(end)
      if (paged) {
        expect(writes).toBe(0)
        let request_id = await vi.waitUntil(
          () => controller.actor.getSnapshot().context.replayPageRequestId
        )
        if (scenario.endsWith('cancel')) {
          expect(controller.isResumingInterruptedTurn.peek()).toBe(true)
          controller.cancel()
        }
        const reconnect = scenario.includes('reconnect')
        if (
          scenario.endsWith('timeout') ||
          scenario.endsWith('load failure') ||
          reconnect
        ) {
          if (scenario.endsWith('repeated cursor')) {
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                request_id,
                messages: [],
                next_cursor: 'prompt',
              },
            })
            expect(
              controller.actor.getSnapshot().context.replayPageError
            ).toContain('reconnect')
          } else if (scenario.endsWith('load failure')) {
            peer.receive({
              replay_page_error: {
                request_id,
                code: 'load_failed',
                detail: 'Try again',
              },
            })
          } else
            controller.actor.send({
              type: ZookeeperManagerTransitions.ReplayPageTimeout,
              requestId: request_id,
            })
          if (earlierWrite) {
            previous.resolve(undefined)
            await controller.waitForProjectEdits()
            expect(await readTextFile(operations, cover.path)).toBe(typed)
          }
          await Promise.resolve()
          expect(controller.hasPendingWork.peek()).toBe(true)
          expect(writes).toBe(0)
          const recover = async (attempt: number, redelivery: boolean) => {
            peer.closeWithCode(1006)
            expect(controller.hasPendingWork.peek()).toBe(true)
            if (scenario.endsWith('editor rebind')) {
              rebound = controller.rebindEditor(kclManager)
              await Promise.resolve()
            }
            controller.reconnect()
            if (scenario.endsWith('setup failure')) {
              for (let i = 0; i < NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS; i++) {
                const failed = await vi.waitUntil(
                  () => ControllableSetupWebSocket.instances[attempt + i]
                )
                failed.open()
                await vi.waitUntil(() =>
                  failed.sentPayloads.includes(
                    JSON.stringify({ type: 'list_modes' })
                  )
                )
                failed.closeWithCode(1006)
              }
              await vi.waitUntil(
                () => controller.actor.getSnapshot().context.setupFailed
              )
              expect(controller.hasPendingWork.peek()).toBe(true)
              expect(writes).toBe(0)
              attempt += NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS
              controller.reconnect()
            }
            peer = await vi.waitUntil(
              () => ControllableSetupWebSocket.instances[attempt]
            )
            peer.open()
            await vi.waitUntil(() =>
              peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
            )
            const records: unknown[] = []
            if (separateDrops && attempt === 2) {
              peer.receive({
                replay_page: {
                  conversation_id: conversationId,
                  messages: [encodeReplayMessage({ delta: { delta: 'Next' } })],
                  next_cursor: 'second-prompt',
                },
              })
              peer.receive(secondEdit)
              peer.receive(end)
              finishSetup()
              return
            }
            if (!separate)
              records.push(edit(initialCode, unrelated ? 'other' : savedCode))
            if (twoPrompts) {
              if (!separate) records.push(end)
              records.push(secondRequest)
            }
            if (!delayed && (!redelivery || scenario.includes('overlapping')))
              records.push(
                edit(initialCode, typed, repeat ? mainFile.name : part.name)
              )
            if (repeat && scenario.endsWith('replay'))
              records.push(edit(initialCode, savedCode))
            if (three && scenario.includes('overlapping'))
              records.push(edit(initialCode, savedCode, cover.name))
            if (separateDrops) records.push(end, secondRequest, secondEdit)
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                messages: (redelivery ||
                delayed ||
                scenario.endsWith('repeated live')
                  ? records
                  : [...records, end]
                ).map(encodeReplayMessage),
                next_cursor: 'retry-prompt',
              },
            })
            if (scenario.endsWith('repeated live')) {
              receiveEdit(initialCode, savedCode, peer)
              peer.receive(end)
            }
            if (redelivery) {
              receiveEdit(initialCode, typed, peer, part.name)
              if (scenario.includes('progress'))
                peer.receive({ delta: { delta: 'And the cover' } })
              if (three) receiveEdit(initialCode, savedCode, peer, cover.name)
              peer.receive(end)
            }
            finishSetup()
          }
          if (reconnect) {
            const twice = scenario.endsWith('twice')
            await recover(2, twice || scenario.endsWith('redelivery'))
            if (twice || separateDrops) {
              await vi.waitUntil(
                () => controller.actor.getSnapshot().context.replayPageRequestId
              )
              expect(writes).toBe(0)
              await recover(3, false)
            }
          } else {
            const stale = { ...request, project_id: 'local:other' }
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                request_id,
                messages: [encodeReplayMessage(stale)],
              },
            })
            controller.actor.send({
              type: ZookeeperManagerTransitions.ReplayPageFetch,
            })
          }
          const next = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          expect(next).not.toBe(request_id)
          request_id = next
          expect(writes).toBe(0)
        }
        expect(controller.hasPendingWork.peek()).toBe(true)
        if (newer) {
          peer.receive(secondRequest)
          peer.receive(secondEdit)
          peer.receive(end)
          expect(writes).toBe(0)
          if (scenario.endsWith('extra page')) {
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                request_id,
                messages: [encodeReplayMessage({ delta: { delta: 'Older' } })],
                next_cursor: 'earliest',
              },
            })
            request_id = await vi.waitUntil(
              () => controller.actor.getSnapshot().context.replayPageRequestId
            )
          }
        }
        const page = {
          replay_page: {
            conversation_id: conversationId,
            request_id,
            messages: (separate
              ? [request, edit(initialCode, savedCode), end]
              : [request]
            ).map(encodeReplayMessage),
          },
        }
        peer.receive(page)
        peer.receive(page)
      }
      if (delayed) {
        await vi.waitUntil(() => writes === 1)
        await controller.waitForProjectEdits()
        await vi.waitFor(() =>
          expect(
            controller.actor.getSnapshot().context.replayPageRequestId
          ).toBeUndefined()
        )
        expect(
          controller.actor
            .getSnapshot()
            .matches(ZookeeperManagerStates.WaitForContinueCheck)
        ).toBe(true)
        expect(controller.hasPendingWork.peek()).toBe(true)
        if (scenario.includes('superseded')) {
          peer.receive(secondRequest)
          peer.receive(secondEdit)
          peer.receive(end)
          finishWrites.resolve(undefined)
          await controller.waitForProjectEdits()
          expect(writes).toBe(2)
          expect(await readTextFile(operations, mainFile.path)).toBe(
            currentVersion ? typed : savedCode
          )
          expect(await readTextFile(operations, part.path)).toBe(initialCode)
          expect(controller.hasPendingWork.peek()).toBe(false)
          return
        }
        receiveEdit(initialCode, typed, peer, part.name)
        peer.receive(end)
      }
      if (firstForeign || secondForeign) {
        await vi.waitUntil(() => writes === 1)
        await controller.waitForProjectEdits()
        expect(writes).toBe(1)
        expect(await readTextFile(operations, mainFile.path)).toBe(
          firstForeign ? initialCode : savedCode
        )
        expect(await readTextFile(operations, part.path)).toBe(
          secondForeign ? initialCode : typed
        )
        return
      }
      if (mismatch || unrelated) {
        await controller.waitForProjectEdits()
        expect(controller.hasPendingWork.peek()).toBe(false)
        // An unverified earlier batch must not discard a later verified turn.
        expect(writes).toBe(newer ? 1 : 0)
        expect(await readTextFile(operations, mainFile.path)).toBe(
          newer ? typed : initialCode
        )
        expect(await readTextFile(operations, part.path)).toBe(initialCode)
        return
      }
      await vi.waitFor(() => expect(writes).toBe(2))
      expect(await readTextFile(operations, mainFile.path)).toBe(savedCode)
      expect(controller.hasPendingWork.peek()).toBe(true)
      finishWrites.resolve(undefined)
      await controller.waitForProjectEdits()
      await rebound
      await vi.waitUntil(() =>
        controller.actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
      )
      if (repeat)
        expect(await readTextFile(operations, mainFile.path)).toBe(savedCode)
      else expect(await readTextFile(operations, part.path)).toBe(typed)
      if (three)
        expect(await readTextFile(operations, cover.path)).toBe(savedCode)
      if (newer || separateDrops)
        expect(await readTextFile(operations, mainFile.path)).toBe(
          newer && !currentVersion ? savedCode : typed
        )
      expect(writes).toBe(three || repeat || newer || separateDrops ? 3 : 2)
      expect(controller.hasPendingWork.peek()).toBe(false)
      expect(peer.sentPayloads).not.toContain(
        JSON.stringify({ type: 'system', command: 'continue' })
      )
      return
    }
    if (cloud) {
      for (const type of ['cloud_project_saved', 'project_write_file']) {
        socket.receive({
          tool_output: {
            result: {
              type,
              call_id: type,
              project_id: `cloud:${project.cloudProjectId}`,
              ok: true,
              output: { id: project.cloudProjectId, revision: '2' },
            },
          },
        })
      }
      receiveEdit(initialCode, savedCode)
      socket.receive({ end_of_stream: { whole_response: 'Done.' } })
      await waitFor(
        controller.actor,
        (state) => !state.context.awaitingResponse
      )
      await controller.waitForProjectEdits()
      expect(await readTextFile(operations, mainFile.path)).toBe(initialCode)
      expect(document.contents.peek()).toBe(initialCode)
      expect(kclManager.code).toBe(initialCode)
      expect(refresh).not.toHaveBeenCalled()
      expect(refreshProject).not.toHaveBeenCalled()
      expect(cloudRequest).toMatchObject({
        cloud_project: {
          project_id: `cloud:${project.cloudProjectId}`,
          expected_revision: '3',
        },
      })
      expect(cloudRequest).not.toHaveProperty('current_files')
      return
    }
    expect(sentPrompts).toEqual([
      { text: 'Make 20 cubes', mainFile: initialCode },
    ])
    if (scenario === 'opening') {
      const intermediate = 'cubeCount = 10\n'
      receiveEdit(initialCode, intermediate)
      receiveEdit(intermediate, savedCode)
    } else {
      receiveEdit(initialCode, savedCode)
    }
    if (bound) {
      await vi.waitFor(() => expect(refreshProject).toHaveBeenCalled())
      expect(kclManager.code).toBe(typing ? typed : savedCode)
      expect(document.contents.peek()).toBe(typing ? typed : savedCode)
      expect(saving.state(document).peek().dirty).toBe(typing)
    }
    socket.receive({ end_of_stream: { whole_response: 'I made 20 cubes.' } })
    await expect
      .poll(() => readTextFile(operations, mainFile.path))
      .toBe(savedCode)
    if (!scoped) {
      await waitFor(
        controller.actor,
        (state) =>
          state.matches(ZookeeperManagerStates.Ready) &&
          !state.context.awaitingResponse,
        { timeout: 5_000 }
      )

      expect(
        controller.runConversationAction(conversationId, {
          type: 'prompt',
          prompt: 'Add one more cube',
        })
      ).toBeUndefined()
    }
    await waitFor(controller.actor, (state) => state.context.awaitingResponse, {
      timeout: 5_000,
    })
    await expect.poll(() => sentPrompts).toHaveLength(2)
    if (scoped)
      expect(refreshProject).toHaveBeenCalledTimes(
        scenario === 'opening' ? 2 : 1
      )
    if (scenario === 'opening') expect(kclManager.code).toBe(savedCode)
    const expected = typing ? typed : savedCode
    if (!background) {
      expect(document.contents.peek()).toBe(expected)
      expect(saving.state(document).peek().dirty).toBe(typing)
    }
    expect(sentPrompts).toEqual([
      { text: 'Make 20 cubes', mainFile: initialCode },
      { text: 'Add one more cube', mainFile: expected },
    ])
  } finally {
    previous.resolve(undefined)
    finishWrites.resolve(undefined)
    await controller.dispose()
    if (migration) {
      localStorage.removeItem(`zookeeper.migrationOriginals.${conversationId}`)
      localStorage.removeItem(`zookeeper.migrationRestoreCandidate.${path}`)
    }
    vi.unstubAllGlobals()
    projects.closeProject()
    await registry.dispose()
    await scheduler.dispose()
  }
}
