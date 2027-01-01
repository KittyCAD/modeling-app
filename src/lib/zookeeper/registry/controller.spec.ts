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
  ZOOKEEPER_REPLAY_PAGE_TIMEOUT_MS,
  ZookeeperManagerStates,
  ZookeeperManagerTransitions,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { buildModelingMachineInput } from '@src/unitTestUtils'

it('sends saved KCL with a Projects follow-up after leaving the editor', () =>
  exerciseEdit('projects'))

it('sends updated KCL with a queued follow-up when another Workspace chat is open', () =>
  exerciseEdit('detached'))

it('saves a detached edit after retrying a chat with a delayed project ID', () =>
  exerciseEdit('delayed ID'))

// Each group uses one socket sequence. Set the shared setup once, then
// vary the order of events explicitly. Test titles only describe the inputs.
const recoveryGroups = [
  {
    kind: 'first prompt empty replay',
    common: [],
    variants: [[], ['after setup'], ['with edit'], ['queued'], ['paged']],
  },
  {
    kind: 'nested deletion',
    common: ['fresh'],
    variants: [[], ['after setup'], ['manual save'], ['forward slash']],
  },
  {
    kind: 'lagging replay and migration',
    common: [],
    variants: [
      ['replayed migration'],
      ['replayed migration', 'after setup'],
      ['replayed migration', 'no project'],
      ['replayed migration', 'current project'],
      ['replayed migration', 'current project', 'after setup'],
      ['fresh', 'replayed migration', 'current project'],
      ['fresh', 'replayed migration', 'current project', 'after setup'],
      ['fresh', 'replayed migration', 'current project', 'manual save'],
      ['fresh', 'replayed migration'],
      ['fresh', 'replayed migration', 'no project'],
      ['lagging replay'],
      ['lagging replay', 'after setup'],
      ['lagging replay', 'duplicate'],
      ['lagging replay', 'duplicate', 'after setup'],
      ['lagging replay', 'same file'],
      ['lagging replay', 'same file', 'cumulative'],
      ['lagging replay', 'same file', 'cumulative', 'after setup'],
      ['lagging replay', 'same file', 'cumulative', 'restored'],
      ['lagging replay', 'same file', 'new run', 'cumulative'],
      ['lagging replay', 'same file', 'manual save'],
      ['lagging replay', 'same file', 'cumulative', 'manual save'],
      ['lagging replay', 'same file', 'cumulative', 'duplicate'],
      ['lagging replay', 'second reconnect'],
      ['lagging replay', 'same file', 'second reconnect'],
    ],
  },
  {
    kind: 'dependent edits',
    common: ['fresh'],
    variants: [
      [],
      ['manual save'],
      ['across prompts'],
      ['across prompts', 'manual save'],
      ['reconnect'],
      ['reconnect', 'manual save'],
      ['reconnect', 'across prompts'],
      ['one run'],
      ['three runs'],
      ['unfinished'],
      ['mismatched'],
      ['replay only'],
      ['reversed'],
      ['reversed', 'pending'],
      ['reversed', 'manual save'],
      ['reversed', 'reconnect'],
      ['reversed', 'across prompts'],
      ['reversed', 'three runs'],
      ['reversed', 'unfinished'],
      ['reversed', 'one run'],
      ['recreate'],
      ['recreate', 'manual save'],
      ['recreate', 'across prompts'],
      ['recreate', 'reversed'],
      ['recreate', 'reversed', 'unfinished'],
      ['recreate', 'reversed', 'manual save'],
      ['recreate', 'reversed', 'across prompts'],
      ['rebind'],
      ['reversed', 'rebind'],
      ['recreate', 'reversed', 'rebind'],
      ['recreate', 'rebind', 'manual save'],
    ],
  },
  {
    kind: 'peer baseline',
    common: ['fresh'],
    variants: [
      ['deletion'],
      ['deletion', 'restored'],
      [],
      ['restored'],
      ['deletion', 'same prompt'],
      ['deletion', 'same run'],
      ['failed'],
      ['failed', 'deletion'],
    ],
  },
  {
    kind: 'stalled edit during resume',
    common: ['fresh'],
    variants: [
      [],
      ['cancel'],
      ['exhausted'],
      ['timeout'],
      ['prompt only'],
      ['prompt only', 'timeout'],
      ['prompt only', 'cancel'],
      ['prompt only', 'exhausted'],
      ['prompt and edit'],
      ['live prompt'],
      ['live prompt', 'timeout'],
      ['live prompt', 'with edit'],
      ['live prompt', 'with edit', 'timeout'],
      ['live prompt', 'delayed text'],
      ['live prompt', 'delayed text', 'timeout'],
      ['live prompt', 'delayed text', 'with edit'],
      ['live prompt', 'delayed text', 'with edit', 'timeout'],
      ['live prompt', 'delayed text', 'with edit', 'detach'],
      ['live prompt', 'delayed text', 'with edit', 'detach', 'timeout'],
      ['live prompt', 'delayed text', 'with edit', 'edit between', 'detach'],
      ['prompt only', 'detach', 'silent peer'],
      ['live prompt', 'delayed text', 'with edit', 'edit first'],
      ['live prompt', 'delayed text', 'with edit', 'edit first', 'timeout'],
      [
        'live prompt',
        'delayed text',
        'with edit',
        'edit first',
        'resume early',
      ],
      [
        'live prompt',
        'delayed text',
        'with edit',
        'edit first',
        'resume later',
      ],
      [
        'live prompt',
        'delayed text',
        'with edit',
        'edit first',
        'resume later',
        'timeout',
      ],
      [
        'live prompt',
        'delayed text',
        'with edit',
        'edit first',
        'repeat before lookup',
      ],
      [
        'live prompt',
        'delayed text',
        'with edit',
        'edit first',
        'repeat after lookup',
      ],
      [
        'live prompt',
        'delayed text',
        'with edit',
        'edit first',
        'repeat after lookup',
        'timeout',
      ],
      ['live prompt', 'delayed text', 'with edit', 'edit first', 'detach'],
      [
        'live prompt',
        'delayed text',
        'with edit',
        'edit first',
        'detach',
        'silent peer',
      ],
      [
        'live prompt',
        'delayed text',
        'with edit',
        'edit first',
        'detach',
        'timeout',
      ],
      [
        'live prompt',
        'delayed text',
        'with edit',
        'edit first',
        'detach',
        'disconnect',
      ],
      ['live prompt', 'delayed text', 'with edit', 'edit between'],
      ['live prompt', 'delayed text', 'with edit', 'edit between', 'timeout'],
      ['live prompt', 'delayed text', 'final only'],
    ],
  },
  {
    kind: 'resume snapshot',
    common: ['original socket'],
    variants: [
      [],
      ['restored'],
      ['deletion'],
      ['deletion', 'restored'],
      ['earlier redelivery'],
      ['prior save'],
    ],
  },
  {
    kind: 'live edit',
    common: [],
    variants: [
      [],
      ['second'],
      ['delete'],
      ['returned'],
      ['unchanged on disk', 'no diff'],
      ['no diff'],
      ['second', 'empty diff run', 'unchanged on disk'],
      ['second', 'empty diff run', 'restored'],
      ['second', 'empty diff run'],
      ['delete without previous contents'],
      ['delete without previous contents', 'restored'],
      ['delete without previous contents', 'manual save'],
      ['malformed diff', 'unchanged on disk'],
      ['malformed diff'],
      ['malformed diff', 'second', 'unchanged on disk'],
      ['malformed diff', 'second', 'restored'],
    ],
  },
  {
    kind: 'after deletion',
    common: ['original socket'],
    variants: [
      [],
      ['restored'],
      ['reconnect'],
      ['reconnect', 'restored'],
      ['modify', 'restored'],
      ['modify'],
    ],
  },
  {
    kind: 'retry recreated file',
    common: ['fresh'],
    variants: [[], ['manual']],
  },
  {
    kind: 'retry',
    common: ['fresh'],
    variants: [
      [],
      ['manual save'],
      ['manual restore'],
      ['nested file'],
      ['nested file', 'mixed separators'],
      ['nested file', 'manual save'],
    ],
  },
  {
    kind: 'recovered baseline',
    common: [],
    variants: [
      ['across prompts'],
      ['across prompts', 'saved again'],
      [],
      ['saved again'],
    ],
  },
  {
    kind: 'recovered creation',
    common: ['fresh'],
    variants: [
      [],
      ['reversed'],
      ['after setup'],
      ['reversed', 'after setup'],
      ['manual save'],
      ['already present'],
    ],
  },
  {
    kind: 'saved file',
    common: ['fresh'],
    variants: [[], ['after setup'], ['created'], ['deleted'], ['missing diff']],
  },
  {
    kind: 'live text in paged history',
    common: ['fresh', 'paged'],
    variants: [[], ['before setup'], ['cancel']],
  },
  {
    kind: 'local prompt',
    common: ['fresh'],
    variants: [
      [],
      ['echo'],
      ['lookup timeout'],
      ['long history'],
      ['long history', 'echo'],
      ['long history', 'cancel'],
      ['long history', 'mixed'],
      ['long history', 'mixed', 'echo'],
      ['long history', 'unconfirmed'],
      ['long history', 'repeated batch', 'unconfirmed'],
      ['long history', 'repeated batch', 'queued', 'unconfirmed'],
      ['recheck timeout', 'long history', 'repeated batch', 'unconfirmed'],
      ['long history', 'without a prompt ID'],
      ['long history', 'without a prompt ID', 'or project ID'],
      ['long history', 'without a prompt ID', 'or project ID', 'missing name'],
      ['long history', 'without a prompt ID', 'or project ID', 'other project'],
      ['long history', 'newer page'],
      ['long history', 'newer page', 'echo'],
      ['long history', 'newer page', 'split'],
      ['long history', 'delayed completion'],
      ['long history', 'delayed completion', 'echo'],
      ['long history', 'delayed completion', 'split'],
      ['long history', 'delayed completion', 'completion stale'],
      ['long history', 'delayed completion', 'completion stale', 'echo'],
      [
        'long history',
        'delayed completion',
        'completion stale',
        'after lookup',
      ],
      ['long history', 'delayed completion', 'completion stale', 'older page'],
      [
        'long history',
        'delayed completion',
        'completion stale',
        'older page',
        'after lookup',
      ],
      [
        'long history',
        'delayed completion',
        'completion stale',
        'older page',
        'partial',
      ],
      [
        'long history',
        'delayed completion',
        'completion stale',
        'stale on reconnect',
      ],
      [
        'long history',
        'delayed completion',
        'completion stale',
        'stale on reconnect',
        'split',
      ],
      ['long history', 'trailing duplicate'],
      ['long history', 'trailing duplicate', 'echo'],
      ['older echo after reply'],
      ['older echo after reply', 'echo'],
      ['older echo after reply', 'long history'],
      ['older echo after reply', 'long history', 'echo'],
      ['unidentified echo after reply', 'lookup timeout', 'queued'],
      ['unidentified echo after reply', 'long history', 'queued'],
      ['unidentified echo after reply', 'long history', 'delayed completion'],
      ['unidentified echo after reply', 'long history', 'newer page'],
      ['older echo before completion'],
      ['current echo before completion'],
      ['current echo before completion', 'long history'],
      ['long history', 'repeated prompt', 'echo'],
      ['long history', 'repeated prompt', 'cancel'],
      ['long history', 'repeated prompt', 'anonymous'],
      ['long history', 'repeated prompt', 'late activity'],
      ['long history', 'no diff'],
      ['long history', 'no diff', 'echo'],
      ['long history', 'no diff', 'manual save'],
      ['long history', 'no diff', 'newer page', 'split'],
      ['long history', 'no diff', 'unconfirmed'],
      ['long history', 'progress'],
      ['long history', 'progress', 'echo'],
      ['long history', 'progress', 'verify live'],
      ['long history', 'progress', 'verify live', 'echo'],
      ['long history', 'progress', 'verify live', 'other project'],
      ['long history', 'progress', 'verify live', 'different prompt'],
      ['long history', 'progress', 'verify live', 'different edit'],
      ['long history', 'progress', 'verify live', 'name only'],
      ['long history', 'progress', 'verify live', 'disconnect'],
    ],
  },
  {
    kind: 'first edit after new prompt',
    common: [],
    variants: [
      ['fresh'],
      ['fresh', 'before setup'],
      ['fresh', 'split'],
      ['fresh', 'with local edit'],
      ['fresh', 'with local edit', 'split'],
      ['fresh', 'timestamped'],
      ['with local edit'],
      ['with local edit', 'split'],
      ['with local edit', 'before setup'],
    ],
  },
  {
    kind: 'failed live write after completion',
    common: [],
    variants: [
      [],
      ['with echo'],
      ['after new user'],
      ['superseded'],
      ['other file'],
    ],
  },
  { kind: 'failed replay on same socket', common: [], variants: [[]] },
  {
    kind: 'superseded edit',
    common: [],
    variants: [
      [],
      ['after setup'],
      ['anonymous'],
      ['different prompt'],
      ['other project'],
      ['other project', 'manual save'],
      ['multiple files'],
      ['deleted file'],
      ['unfinished'],
      ['unfinished', 'anonymous'],
      ['unfinished', 'anonymous', 'after setup'],
    ],
  },
  {
    kind: 'replay edits',
    common: [],
    variants: [
      [],
      ['retained prompt', 'reversed'],
      ['no ownership'],
      [
        'no ownership',
        'unfinished',
        'same file',
        'anonymous',
        'split',
        'reversed',
      ],
      ['reversed'],
      ['pending', 'reversed'],
      ['same file', 'reversed'],
      ['same file', 'pending', 'reversed'],
      ['unfinished', 'same file', 'reversed'],
      ['unfinished', 'same file', 'anonymous', 'reversed'],
      ['unfinished', 'same file', 'split', 'reversed'],
      ['unfinished', 'same file', 'anonymous', 'split', 'reversed'],
      ['unfinished', 'same file', 'three', 'split', 'reversed'],
      ['unfinished', 'same file', 'three', 'anonymous', 'split', 'reversed'],
      [
        'unfinished',
        'same file',
        'three',
        'anonymous',
        'split',
        'after resume',
        'reversed',
      ],
      [
        'unfinished',
        'same file',
        'anonymous',
        'split',
        'after resume',
        'reversed',
      ],
      ['unfinished', 'reversed'],
    ],
  },
  {
    kind: 'queued history',
    common: ['fresh'],
    variants: [
      [],
      ['during encoding'],
      ['during encoding', 'older echo'],
      ['during encoding', 'older echo', 'timeout'],
      ['during encoding', 'older echo', 'long history'],
      ['during encoding', 'live peer'],
    ],
  },
  {
    kind: 'duplicate after completion',
    common: [],
    variants: [
      [],
      ['split'],
      ['split', 'pending'],
      ['before last'],
      ['before first'],
      ['before first', 'pending'],
      ['with echo'],
      ['after new user'],
      ['without prompt'],
    ],
  },
  {
    kind: 'delayed edit after duplicate completion',
    common: [],
    variants: [
      [],
      ['split'],
      ['with echo'],
      ['during lookup'],
      ['before setup'],
      ['intermediate page'],
      ['intermediate page', 'before setup'],
      ['intermediate page', 'with echo'],
      ['intermediate page', 'local'],
      ['intermediate page', 'exhausted'],
    ],
  },
  {
    kind: 'stale prompt on older page',
    common: [],
    variants: [[], ['after setup'], ['split'], ['during lookup']],
  },
  {
    kind: 'answer during setup',
    common: [],
    variants: [
      [],
      ['distinct text'],
      ['identical text'],
      ['identical text', 'split'],
      ['new run'],
      ['split'],
      ['paged'],
      ['after old edit'],
      ['after old edit', 'split'],
      ['mixed project edits'],
      ['mixed project edits', 'split'],
      ['mixed project edits', 'reverse'],
      ['mixed project edits', 'after resume'],
      ['mixed project edits', 'after resume', 'old run'],
      ['mixed project edits', 'paged'],
      ['mixed project edits', 'paged', 'with echo'],
      ['mixed project edits', 'paged', 'with echo', 'split'],
      ['mixed project edits', 'paged', 'with echo', 'reverse'],
      ['mixed project edits', 'paged', 'with echo', 'after resume'],
      ['mixed project edits', 'paged', 'with echo', 'after resume', 'old run'],
      ['mixed project edits', 'paged', 'known current run'],
      ['mixed project edits', 'paged', 'known current run', 'split'],
      ['mixed project edits', 'paged', 'known current run', 'after resume'],
      [
        'mixed project edits',
        'paged',
        'known current run',
        'with echo',
        'after resume',
      ],
    ],
  },
  {
    kind: 'edits after resume',
    common: ['original socket'],
    variants: [
      [],
      ['history'],
      ['failed history', 'history'],
      ['older run', 'history'],
      ['stale echo'],
      ['stale echo', 'history'],
      ['late stale echo'],
      ['late stale echo', 'before completion'],
      ['late stale echo', 'before completion', 'and queue'],
      ['late stale echo', 'before completion', 'identical', 'and queue'],
      ['late stale echo', 'before completion', 'identical', 'activity'],
      ['late stale echo', 'before completion', 'identical', 'reasoning'],
      ['late stale echo', 'old completion'],
      ['late stale echo', 'new run'],
      ['late stale echo', 'first edit', 'new run'],
      ['late stale echo', 'new run', 'stale patch'],
      ['late stale echo', 'first edit', 'new run', 'stale patch'],
      ['late stale echo', 'foreign edit'],
      ['late stale echo', 'foreign edit', 'after progress'],
      ['stale echo', 'before completion'],
    ],
  },
  {
    kind: 'newer prompt after replay',
    common: [],
    variants: [
      [],
      ['mismatch'],
      ['after user'],
      ['after completion'],
      ['before user'],
      ['after completion', 'mismatch'],
      ['after completion', 'unavailable'],
      ['without echo'],
      ['without echo', 'before user'],
      ['without echo', 'before user', 'unavailable'],
      ['without echo', 'before user', 'queued', 'unavailable'],
      ['without echo', 'before user', 'mismatch'],
      ['without echo', 'after user'],
      ['without echo', 'timestamped'],
      ['without echo', 'timestamped', 'before user', 'queued', 'unavailable'],
      ['without echo', 'timestamped', 'before user'],
    ],
  },
  {
    kind: 'dual replay',
    common: [],
    variants: [
      [],
      ['foreign first'],
      ['anonymous', 'foreign first'],
      ['paged'],
      ['paged', 'anonymous', 'foreign first'],
      ['paged', 'anonymous', 'anonymous three', 'foreign first'],
      ['paged', 'anonymous', 'anonymous three'],
      ['paged', 'anonymous', 'no echo', 'foreign first'],
      ['paged', 'anonymous', 'no echo', 'older', 'foreign first'],
      ['paged', 'anonymous', 'no echo', 'older'],
      ['paged', 'anonymous', 'no echo', 'older', 'two pages', 'foreign first'],
      ['fresh', 'split', 'after user', 'foreign first'],
      ['fresh', 'split', 'after user'],
      ['fresh', 'split', 'after edit', 'foreign first'],
      ['fresh', 'split', 'after edit'],
      ['fresh', 'split', 'before user', 'foreign first'],
      ['fresh', 'split', 'before user'],
      ['fresh', 'anonymous', 'split', 'before user', 'foreign first'],
      ['fresh', 'anonymous', 'split', 'before user'],
      ['fresh', 'anonymous', 'split', 'after user', 'foreign first'],
      [
        'fresh',
        'paged',
        'anonymous',
        'older',
        'split',
        'before user',
        'foreign first',
      ],
      ['fresh', 'paged', 'anonymous', 'older', 'split', 'before user'],
      ['fresh', 'paged', 'older', 'split', 'after user'],
      ['fresh', 'paged', 'older', 'split', 'before user', 'foreign first'],
      ['fresh', 'paged', 'older', 'split', 'before user'],
      ['fresh', 'paged', 'progress page', 'before setup'],
      ['fresh', 'paged', 'progress page', 'before setup', 'foreign first'],
      ['fresh', 'paged', 'progress page', 'after setup'],
      ['fresh', 'paged', 'progress page', 'after setup', 'foreign first'],
      ['resumed', 'split', 'after user', 'foreign first'],
      ['resumed', 'anonymous', 'split', 'before user', 'foreign first'],
      [
        'resumed',
        'paged',
        'anonymous',
        'older',
        'split',
        'before user',
        'foreign first',
      ],
      [
        'resumed',
        'paged',
        'anonymous',
        'older',
        'split',
        'before user',
        'early completion',
        'foreign first',
      ],
      [
        'resumed',
        'paged',
        'anonymous',
        'older',
        'split',
        'before user',
        'early completion',
        'reconnect',
        'foreign first',
      ],
      ['anonymous', 'no echo'],
    ],
  },
  {
    kind: 'acknowledged edits',
    common: [],
    variants: [
      [],
      ['active turn'],
      ['reversed', 'active turn'],
      ['reversed', 'without echo', 'active turn'],
      ['pending write', 'reversed', 'active turn'],
      ['paged', 'reversed', 'active turn'],
      ['reversed', 'with fresh edits', 'active turn'],
      ['paged', 'active turn'],
      ['paged', 'after setup', 'active turn'],
      ['paged', 'without echo', 'active turn'],
      ['without echo', 'active turn'],
      ['pending write', 'without echo', 'active turn'],
      ['pending write', 'paged', 'without echo', 'active turn'],
      ['migration', 'without echo', 'active turn'],
      ['migration', 'paged', 'without echo', 'active turn'],
      ['split', 'active turn'],
      ['paged', 'split', 'active turn'],
      ['across prompts'],
      ['failed write'],
      ['failed write', 'across prompts'],
      ['failed write', 'to two files'],
      ['failed write', 'without echo', 'active turn'],
      ['intentionally'],
    ],
  },
  {
    kind: 'retry overlap',
    common: [],
    variants: [
      [],
      ['echo'],
      ['missing prompt'],
      ['missing prompt', 'after paging'],
    ],
  },
  {
    kind: 'edits during setup',
    common: [],
    variants: [
      [],
      ['completion'],
      ['completion', 'without new prompt'],
      ['mismatch'],
      ['replay', 'mismatch'],
      ['fresh'],
      ['fresh', 'replay'],
      ['fresh', 'replay', 'known prompt', 'ID on live prompt only'],
      ['fresh', 'replay', 'known prompt', 'ID on live prompt only', 'mismatch'],
      ['fresh', 'paged'],
      ['paged', 'mismatch'],
      ['paged', 'cancel'],
      ['paged', 'after setup'],
      ['paged', 'timeout'],
      ['paged', 'load failure'],
      ['paged', 'reconnect'],
      ['paged', 'reconnect', 'mismatch'],
      ['paged', 'reconnect', 'redelivery'],
      ['paged', 'reconnect', 'unrelated'],
      ['paged', 'reconnect', 'twice'],
      ['paged', 'reconnect', 'repeated cursor'],
      ['paged', 'reconnect', 'three redelivery', 'redelivery'],
      ['paged', 'reconnect', 'overlapping', 'redelivery'],
      ['paged', 'reconnect', 'overlapping', 'three redelivery', 'redelivery'],
      [
        'paged',
        'reconnect',
        'overlapping',
        'progress',
        'three redelivery',
        'redelivery',
      ],
      ['paged', 'reconnect', 'setup failure'],
      ['paged', 'earlier write', 'timeout'],
      ['paged', 'earlier write', 'load failure'],
      ['paged', 'reconnect', 'repeated replay'],
      ['paged', 'reconnect', 'repeated live'],
      ['paged', 'reconnect', 'two prompts'],
      ['paged', 'reconnect', 'two prompts', 'separate pages'],
      ['paged', 'reconnect', 'editor rebind'],
      ['paged', 'reconnect', 'two prompts', 'first foreign'],
      ['paged', 'reconnect', 'two prompts', 'second foreign'],
      ['paged', 'reconnect', 'delayed edit'],
      ['paged', 'reconnect', 'superseded', 'delayed edit'],
      ['paged', 'reconnect', 'stale', 'superseded', 'delayed edit'],
      ['paged', 'reconnect', 'known prompt', 'superseded', 'delayed edit'],
      ['paged', 'reconnect', 'newer write'],
      ['paged', 'reconnect', 'stale', 'newer write'],
      ['paged', 'reconnect', 'newer write', 'extra page'],
      ['paged', 'reconnect', 'newer write', 'unrelated'],
      ['paged', 'reconnect', 'separate drops'],
      ['paged', 'dropped setup'],
      ['paged', 'refreshed', 'dropped setup'],
    ],
  },
] as const

type RecoveryGroup = (typeof recoveryGroups)[number]
type RecoveryOption =
  | RecoveryGroup['common'][number]
  | RecoveryGroup['variants'][number][number]

type Recovery = {
  kind: RecoveryGroup['kind']
  options: readonly RecoveryOption[]
}

for (const { kind, common, variants } of recoveryGroups) {
  for (const variant of variants) {
    const options = [...common, ...variant]
    const title = ['buffered', kind, ...options].join(' ')
    it(`checks the project of edits received during ${title}`, () =>
      exerciseEdit({ kind, options }))
  }
}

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
    | 'delayed ID'
    | Recovery
    | 'opening'
    | 'source'
    | 'typing'
    | 'closing'
    | 'non-entry'
    | 'model-typing'
) {
  const scoped = scenario !== 'projects' && scenario !== 'cloud'
  const cloud = scenario === 'cloud' || scenario === 'cloud-workspace'
  const buffered = typeof scenario !== 'string'
  const kind = buffered ? scenario.kind : undefined
  const options = new Set<RecoveryOption>(buffered ? scenario.options : [])
  const has = (option: RecoveryOption) => options.has(option)
  const fresh = has('fresh')
  const mismatch = has('mismatch')
  const unrelated = has('unrelated')
  const paged = has('paged')
  const earlierWrite = has('earlier write')
  const pendingWrite = has('pending write')
  const replayedMigration = has('replayed migration')
  const migration = has('migration')
  const lagging = has('lagging replay')
  const repeat = has('repeated replay') || has('repeated live')
  const twoPrompts = has('two prompts')
  const firstForeign = has('first foreign')
  const secondForeign = has('second foreign')
  const separate = has('separate pages')
  const delayed = has('delayed edit')
  const separateDrops = has('separate drops')
  const newer = has('newer write')
  const three = has('three redelivery')
  const conversationId = '12902000-0000-4000-8000-000000000092'
  const delayedId = scenario === 'delayed ID'
  const background =
    scenario === 'projects' || scenario === 'detached' || delayedId || buffered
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
        fresh || delayedId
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
          initialConversationId: delayedId ? conversationId : undefined,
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
    if (delayedId) {
      expect(controller.conversationLookupFailed.peek()).toBe(true)
      openProject.projectIORefSignal.value = {
        ...project,
        projectId: 'bracket',
      }
      controller.reconnect()
    }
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
      if (delayedId)
        socket.receive({
          replay_page: { conversation_id: conversationId, messages: [] },
        })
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
    if (background && kind !== 'queued history' && kind !== 'local prompt')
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
        kind === 'live edit' ||
        (paged && kind === 'acknowledged edits') ||
        has('original socket')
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
        (newer || (delayed && has('superseded'))) && !unrelated && !has('stale')
      const secondEdit = edit(currentVersion ? savedCode : initialCode, typed)
      secondEdit.tool_output.result.zookeeper_edit_patch.run_id =
        crypto.randomUUID()
      const end = { end_of_stream: { whole_response: 'Updated.' } }
      const finishSetup = () =>
        peer.receive({ conversation_id: { conversation_id: conversationId } })

      const checks = {
        'first prompt empty replay': checkFirstPromptEmptyReplay,
        'nested deletion': checkNestedDeletion,
        'lagging replay and migration': checkLaggingReplayAndMigration,
        'dependent edits': checkDependentEdits,
        'peer baseline': checkPeerBaseline,
        'stalled edit during resume': checkStalledEditDuringResume,
        'resume snapshot': checkResumeSnapshot,
        'live edit': checkLiveEdit,
        'after deletion': checkAfterDeletion,
        'retry recreated file': checkRetryRecreatedFile,
        retry: checkRetry,
        'recovered baseline': checkRecoveredBaseline,
        'recovered creation': checkRecoveredCreation,
        'saved file': checkSavedFile,
        'live text in paged history': checkLiveTextInPagedHistory,
        'local prompt': checkLocalPrompt,
        'first edit after new prompt': checkFirstEditAfterNewPrompt,
        'failed live write after completion':
          checkFailedLiveWriteAfterCompletion,
        'failed replay on same socket': checkFailedReplayOnSameSocket,
        'superseded edit': checkSupersededEdit,
        'replay edits': checkReplayEdits,
        'queued history': checkQueuedHistory,
        'duplicate after completion': checkDuplicateAfterCompletion,
        'delayed edit after duplicate completion':
          checkDelayedEditAfterDuplicateCompletion,
        'stale prompt on older page': checkStalePromptOnOlderPage,
        'answer during setup': checkAnswerDuringSetup,
        'edits after resume': checkEditsAfterResume,
        'newer prompt after replay': checkNewerPromptAfterReplay,
        'dual replay': checkDualReplay,
        'acknowledged edits': checkAcknowledgedEdits,
        'retry overlap': checkRetryOverlap,
        'edits during setup': checkEditsDuringSetup,
      } satisfies Record<Recovery['kind'], () => Promise<void>>
      await checks[scenario.kind]()
      return

      async function checkFirstPromptEmptyReplay() {
        const original = {
          ...request,
          content: 'Make 20 cubes',
          correlation_id: originalId,
          project_id: 'local:' + path,
        }
        const queued = has('queued')
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: [],
            next_cursor: paged ? 'older' : undefined,
          },
        })
        const late = has('after setup')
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
        const edited = has('with edit')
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
      }

      async function checkNestedDeletion() {
        const old = fs.join(path, 'parts', 'old.kcl')
        const created = fs.join(path, 'new.kcl')
        const manual = has('manual save')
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
          has('forward slash') ? 'parts/old.kcl' : 'parts\\old.kcl'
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
        const late = has('after setup')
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
      }

      async function checkLaggingReplayAndMigration() {
        const same = has('same file')
        const manual = has('manual save')
        const target = same || replayedMigration ? mainFile : part
        const local = has('current project')
        const original = {
          ...request,
          project_id: 'local:' + path,
          correlation_id: originalId,
        }
        const migrate = {
          type: 'user',
          content: KCL_MIGRATION_PROMPT,
          project_name: has('no project')
            ? undefined
            : local
              ? 'local:bracket'
              : 'local:other',
          active_file: mainFile.name,
        }
        const next = edit(
          same && !has('cumulative') ? savedCode : initialCode,
          typed,
          target.name
        )
        const old = edit(initialCode, savedCode)
        const newRun = has('new run')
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
        const restored = has('restored')
        if (restored) await operations.writeFile(mainFile.path, initialCode)
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: history.map(encodeReplayMessage),
          },
        })
        const late = has('after setup')
        if (late) await setup()
        if (has('duplicate')) peer.receive(old)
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
        if (has('second reconnect')) {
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
      }

      async function checkDependentEdits() {
        const separate = has('across prompts')
        const manual = has('manual save')
        const mismatched = has('mismatched')
        const replayOnly = has('replay only')
        const reversed = has('reversed')
        const recreate = has('recreate')
        const target = recreate ? part : mainFile
        const first = edit(initialCode, 'cubeCount = 10\n', target.name)
        const third = has('three runs')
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
        if (!has('one run'))
          next.tool_output.result.zookeeper_edit_patch.run_id =
            crypto.randomUUID()
        const records = [
          request,
          first,
          ...(third ? [middle] : []),
          ...(separate ? [end, secondRequest] : []),
          next,
        ]
        const unfinished = has('unfinished')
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
          if (!has('pending')) await controller.waitForProjectEdits()
        }
        expect(fs.peekText(target.path)).toBe(initialCode)
        if (has('rebind')) {
          activeProject.value = originalProject
          await controller.rebindEditor(kclManager)
        }
        if (manual) await operations.writeFile(target.path, typed)
        if (has('reconnect')) {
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
      }

      async function checkPeerBaseline() {
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        finishWrites.resolve(undefined)
        peer.receive(request)
        const change = edit(initialCode, savedCode, part.name)
        const failed = has('failed')
        if (failed) await operations.writeFile(part.path, typed)
        peer.receive(change)
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(failed ? typed : savedCode)
        const restored = has('restored')
        if (restored || failed)
          await operations.writeFile(part.path, initialCode)
        if (!has('same prompt')) {
          peer.receive(end)
          peer.receive(secondRequest)
        }
        const base = failed ? savedCode : initialCode
        const next = edit(base, typed, part.name)
        const result = next.tool_output.result
        if (!has('same run'))
          result.zookeeper_edit_patch.run_id = crypto.randomUUID()
        const deleting = has('deletion')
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
      }

      async function checkStalledEditDuringResume() {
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
        const live = has('live prompt')
        const lateText = has('delayed text')
        const editFirst = has('edit first')
        const between = has('edit between')
        const finalOnly = has('final only')
        const delta = { delta: { delta: 'Working on the new part.' } }
        const promptOnly = has('prompt only') || (live && !has('with edit'))
        if (promptOnly || live || has('prompt and edit')) peer.receive(request)
        if (live && !lateText) peer.receive(delta)
        if (!promptOnly && (!lateText || editFirst)) peer.receive(delayed)
        if (has('repeat before lookup')) peer.receive(request)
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
        const verifyReplayedEdit = async () => {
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
        if (has('detach')) activeProject.value = undefined
        if (has('silent peer'))
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const silentEcho = has('silent peer') && promptOnly
        if ((!lateText && !silentEcho) || has('resume early')) {
          controller.resumeInterruptedTurn()
          expect(controller.isResumingInterruptedTurn.peek()).toBe(true)
        }
        const cancel = has('cancel')
        if (cancel) controller.cancel()
        const timeout = has('timeout')
        const exhausted = has('exhausted')
        if (timeout) {
          const requestId =
            controller.actor.getSnapshot().context.replayPageRequestId
          expect.assert(requestId)
          controller.actor.send({
            type: ZookeeperManagerTransitions.ReplayPageTimeout,
            requestId,
          })
        } else if (exhausted || cancel || live || silentEcho) {
          earlierPage(
            [{ ...request, correlation_id: 'unrelated-2' }, end],
            'third'
          )
        } else earlierPage([request, ...(promptOnly ? [] : [delayed]), end])
        await controller.waitForProjectEdits()
        const command = JSON.stringify({ type: 'system', command: 'continue' })
        if (silentEcho) {
          expect(controller.hasPendingWork.peek()).toBe(true)
          await vi.advanceTimersByTimeAsync(ZOOKEEPER_REPLAY_PAGE_TIMEOUT_MS)
          expect(controller.hasPendingWork.peek()).toBe(false)
          expect(send).not.toHaveBeenCalledWith(command)
          expect(writes).toBe(0)
          return
        }
        if (live) {
          if (lateText) {
            expect(
              controller.actor.getSnapshot().context.awaitingResponse
            ).toBe(false)
            expect(writes).toBe(0)
            if (has('detach')) {
              await Promise.resolve()
              expect(controller.hasPendingWork.peek()).toBe(true)
            }
            if (has('disconnect') || has('silent peer')) {
              if (has('silent peer')) {
                await vi.advanceTimersByTimeAsync(
                  ZOOKEEPER_REPLAY_PAGE_TIMEOUT_MS
                )
                expect(
                  controller.actor.getSnapshot().context.abruptlyClosed
                ).toBe(true)
                vi.useRealTimers()
              } else peer.closeWithCode(1006)
              controller.reconnect()
              await verifyReplayedEdit()
              expect(controller.hasPendingWork.peek()).toBe(false)
              return
            }
            if (between) peer.receive(delayed)
            if (has('repeat after lookup')) peer.receive(request)
            if (has('resume later')) controller.resumeInterruptedTurn()
            if (has('resume early') || has('resume later')) {
              await new Promise((resolve) => setTimeout(resolve, 0))
              expect(send).not.toHaveBeenCalledWith(command)
            }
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
            await verifyReplayedEdit()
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
        expect(!!controller.editWarning?.(conversationId)).toBe(
          !promptOnly && (exhausted || timeout || cancel)
        )
        expect(controller.isResumingInterruptedTurn.peek()).toBe(false)
        expect(controller.hasPendingWork.peek()).toBe(false)
      }

      async function checkResumeSnapshot() {
        const original = {
          ...request,
          correlation_id: originalId,
          project_id: 'local:' + path,
        }
        const previous = edit(initialCode, 'first = 1\n', part.name)
        const priorWrite = has('prior save')
        const redelivery = has('earlier redelivery')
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
        const restored = has('restored')
        if (restored) await operations.writeFile(part.path, initialCode)
        const next = edit(savedCode, typed, part.name)
        const result = next.tool_output.result
        const file = result.zookeeper_edit_patch.changed_files[0]
        file.diff = ''
        const deleting = has('deletion')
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
      }

      async function checkLiveEdit() {
        expect(sentPrompts[0].mainFile).toBe(initialCode)
        const second = has('second')
        const unchanged = has('unchanged on disk')
        const manual = has('restored') ? initialCode : typed
        if (has('delete without previous contents')) {
          finishWrites.resolve(undefined)
          receiveEdit(initialCode, savedCode, socket, part.name)
          await controller.waitForProjectEdits()
          expect(fs.peekText(part.path)).toBe(savedCode)
          const changed = has('restored') || has('manual save')
          if (changed) await operations.writeFile(part.path, manual)
          const deletion = edit(savedCode, '', part.name)
          const result = deletion.tool_output.result
          result.outputs = {}
          result.zookeeper_edit_patch.run_id = crypto.randomUUID()
          Object.assign(result.zookeeper_edit_patch.changed_files[0], {
            status: 'deleted',
            diff: undefined,
          })
          socket.receive(deletion)
          socket.receive(end)
          await controller.waitForProjectEdits()
          expect(fs.peekText(part.path)).toBe(changed ? manual : undefined)
          return
        }
        if (second) {
          receiveEdit(initialCode, savedCode)
          await controller.waitForProjectEdits()
          expect(fs.peekText(mainFile.path)).toBe(savedCode)
        }
        if (!unchanged) {
          document.dispatch({
            changes: { from: 0, to: document.state.doc.length, insert: manual },
          })
          await fs.writeFile(mainFile.path, new TextEncoder().encode(manual))
          saving.adopt(document, manual)
          expect(saving.state(document).peek().dirty).toBe(false)
        }
        if (has('returned')) activeProject.value = originalProject
        const deleting = has('delete')
        const target = deleting ? part : mainFile
        const output = second ? 'width = 14\n' : savedCode
        const change = edit(initialCode, output, target.name)
        const result = change.tool_output.result
        const file = result.zookeeper_edit_patch.changed_files[0]
        if (has('empty diff run'))
          result.zookeeper_edit_patch.run_id = crypto.randomUUID()
        if (has('no diff') || has('empty diff run')) file.diff = ''
        if (has('malformed diff')) {
          result.zookeeper_edit_patch.run_id = crypto.randomUUID()
          file.diff = '--- a/main.kcl\n+++ b/main.kcl\n@@ -1 +1 @@\n-old\n'
          Object.assign(result.outputs, { 'new.kcl': typed })
          const created = edit('', typed, 'new.kcl').tool_output.result
            .zookeeper_edit_patch.changed_files[0]
          Object.assign(created, { status: 'created', contents: typed })
          result.zookeeper_edit_patch.changed_files.push(created)
        }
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
        const expected = unchanged ? output : manual
        if (has('malformed diff'))
          expect(fs.peekText(fs.join(path, 'new.kcl'))).toBe(
            unchanged ? typed : undefined
          )
        expect(await readTextFile(operations, target.path)).toBe(expected)
        expect(document.contents.peek()).toBe(expected)
        activeProject.value = originalProject
        expect(!!controller.editWarning?.(conversationId)).toBe(!unchanged)
        expect(controller.editWarning?.('other')).toBeUndefined()
      }

      async function checkAfterDeletion() {
        finishWrites.resolve(undefined)
        const deletion = edit(initialCode, '', part.name)
        const result = deletion.tool_output.result
        result.outputs = {}
        const removed = result.zookeeper_edit_patch.changed_files[0]
        Object.assign(removed, {
          status: 'deleted',
          previous_contents: initialCode,
          diff: undefined,
        })
        socket.receive(deletion)
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBeUndefined()
        if (has('restored')) await operations.writeFile(part.path, initialCode)
        const modify = has('modify')
        const later = modify
          ? edit(initialCode, savedCode, part.name)
          : edit('', typed, 'new.kcl')
        if (!modify) {
          const patch = later.tool_output.result.zookeeper_edit_patch
          Object.assign(patch.changed_files[0], {
            status: 'created',
            contents: typed,
          })
          patch.changed_files.push(removed)
        }
        const reconnect = has('reconnect')
        if (reconnect) {
          socket.closeWithCode(1006)
          controller.reconnect()
          peer = await vi.waitUntil(
            () => ControllableSetupWebSocket.instances[1]
          )
          peer.open()
          await vi.waitUntil(() =>
            peer.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
          )
          const original = {
            ...request,
            correlation_id: originalId,
            project_id: 'local:' + path,
          }
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              messages: [original, deletion, later, end].map(
                encodeReplayMessage
              ),
            },
          })
          peer.receive(original)
        }
        peer.receive(later)
        peer.receive(end)
        if (reconnect) {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(
          has('restored') ? initialCode : modify ? savedCode : undefined
        )
        expect(fs.peekText(fs.join(path, 'new.kcl'))).toBe(
          !modify && !has('restored') ? typed : undefined
        )
      }

      async function checkRetryRecreatedFile() {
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
        const manual = has('manual')
        if (manual)
          await fs.writeFile(part.path, new TextEncoder().encode(savedCode))
        peer.receive(created)
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(manual ? savedCode : typed)
        expect(controller.hasPendingWork.peek()).toBe(false)
      }

      async function checkRetry() {
        const nested = has('nested file')
        const restore = has('manual restore')
        const manual = has('manual save')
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
            if (!has('mixed separators')) {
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
        expect(controller.editWarning?.(conversationId)).toBeDefined()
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
        expect(!!controller.editWarning?.(conversationId)).toBe(
          manual || restore
        )
        expect(controller.hasPendingWork.peek()).toBe(false)
      }

      async function checkRecoveredBaseline() {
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
        const between = has('across prompts') ? [end, secondRequest] : []
        const savedAgain = has('saved again')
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
      }

      async function checkRecoveredCreation() {
        const created = edit('', savedCode, part.name)
        Object.assign(
          created.tool_output.result.zookeeper_edit_patch.changed_files[0],
          {
            status: 'created',
            contents: savedCode,
          }
        )
        const modified = edit(savedCode, typed, part.name)
        const manual = has('manual save')
        if (has('already present'))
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
        const late = has('after setup')
        if (late) await setup()
        peer.receive(request)
        finishWrites.resolve(undefined)
        const changes = [created, modified]
        if (has('reversed')) changes.reverse()
        for (const change of changes) {
          peer.receive(change)
          if (late) await controller.waitForProjectEdits()
        }
        peer.receive(end)
        if (!late) await setup()
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(manual ? initialCode : typed)
        expect(controller.hasPendingWork.peek()).toBe(false)
      }

      async function checkSavedFile() {
        const change = edit(initialCode, savedCode, part.name)
        const { result } = change.tool_output
        const file = result.zookeeper_edit_patch.changed_files[0]
        if (has('deleted')) {
          Object.assign(file, {
            status: 'deleted',
            previous_contents: initialCode,
          })
          result.outputs = {}
        }
        if (has('created'))
          Object.assign(file, { status: 'created', contents: savedCode })
        if (has('missing diff')) file.diff = ''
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
        const late = has('after setup')
        if (late) await setup()
        peer.receive(request)
        peer.receive(change)
        peer.receive(end)
        if (!late) await setup()
        await controller.waitForProjectEdits()
        expect(fs.peekText(part.path)).toBe(typed)
        expect(controller.hasPendingWork.peek()).toBe(false)
      }

      async function checkLiveTextInPagedHistory() {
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
        const early = has('before setup')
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
        if (has('cancel')) {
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
      }

      async function checkLocalPrompt() {
        const foundOnReconnect = has('stale on reconnect')
        const stale = has('completion stale') && !foundOnReconnect
        const oldEnd = {
          end_of_stream: {
            id: crypto.randomUUID(),
            whole_response: 'Earlier answer.',
          },
        }
        const olderPage = has('older page')
        const prior = stale && !olderPage ? oldEnd : end
        const unidentified = has('missing name') || has('other project')
        const replayed = has('without a prompt ID')
          ? {
              type: 'user',
              content: KCL_MIGRATION_PROMPT,
              ...(has('or project ID') ? {} : { project_id: 'local:' + path }),
              project_name: has('missing name')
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
        const unidentifiedEcho = has('unidentified echo after reply')
        const queuedFollowUp = unidentifiedEcho && has('queued')
        if (queuedFollowUp) {
          controller.sendOrQueue('Check the new file', undefined, [])
        }
        const current = replayed ?? {
          ...secondRequest,
          content: 'Update this file',
          correlation_id: originalId,
        }
        activeProject.value = undefined
        const repeated = has('repeated prompt')
        const manual = has('manual save')
        if (has('no diff')) {
          expect(sentPrompts[0].mainFile).toBe(initialCode)
          secondEdit.tool_output.result.zookeeper_edit_patch.changed_files[0].diff =
            ''
          if (manual) await operations.writeFile(mainFile.path, savedCode)
        }
        if (has('echo') || (repeated && !has('anonymous')))
          peer.receive(current)
        if (has('mixed')) peer.receive(edit(initialCode, savedCode))
        if (!replayed) peer.receive(secondEdit)
        const long = has('long history')
        const cancel = has('cancel')
        const older = { ...request, correlation_id: 'older' }
        const lateEcho =
          has('older echo after reply') ||
          has('older echo before completion') ||
          has('current echo before completion')
        if (has('older echo before completion')) peer.receive(older)
        if (has('current echo before completion')) peer.receive(current)
        if (!long || lateEcho || unidentifiedEcho) {
          peer.receive(end)
        }
        if (unidentifiedEcho) {
          peer.receive({ ...older, correlation_id: 'not-on-this-page' })
        }
        if (has('older echo after reply')) peer.receive(older)
        const request_id = await vi.waitUntil(
          () => controller.actor.getSnapshot().context.replayPageRequestId
        )
        expect(writes).toBe(0)
        if (lateEcho && !long) {
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: [older, end].map(encodeReplayMessage),
            },
          })
          await controller.waitForProjectEdits()
          expect(writes).toBe(1)
          expect(fs.peekText(mainFile.path)).toBe(typed)
          expect(controller.actor.getSnapshot().context.awaitingResponse).toBe(
            false
          )
          activeProject.value = originalProject
          controller.sendOrQueue('Check the new file', undefined, [])
          await vi.waitUntil(() => sentPrompts.length === 2)
          expect(sentPrompts[1].text).toBe('Check the new file')
          peer.receive(end)
          return
        }
        if (queuedFollowUp) {
          expect(controller.queue.peek().map(({ text }) => text)).toEqual([
            'Check the new file',
          ])
        }
        if (long) {
          if (cancel) controller.cancel()
          const duplicate = has('trailing duplicate') || repeated
          if (stale && !has('after lookup')) peer.receive(oldEnd)
          if (duplicate) {
            peer.receive(end)
            if (has('late activity'))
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
                ...(has('partial') ? [] : [older]),
                olderPage ? oldEnd : end,
              ].map(encodeReplayMessage),
              next_cursor: has('partial')
                ? 'previous-prompt'
                : 'many-more-pages',
            },
          })
          if (has('partial')) {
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
            if (has('after lookup')) peer.receive(oldEnd)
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
          if (has('progress')) {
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
            if (has('verify live')) {
              const lookup = await vi.waitUntil(
                () => ControllableSetupWebSocket.instances[1],
                { timeout: 2500 }
              )
              lookup.open()
              await Promise.resolve()
              if (has('disconnect')) {
                peer.closeWithCode(1006)
                await vi.waitUntil(
                  () => lookup.readyState === ControllableSetupWebSocket.CLOSED
                )
                expect(writes).toBe(0)
                return
              }
              const otherPrompt = has('different prompt')
              const otherEdit = has('different edit')
              const sent = conversation?.exchanges.at(-1)?.request
              const verified = {
                ...current,
                ...(otherPrompt && { correlation_id: 'unrelated' }),
                ...(unidentified && { project_id: 'local:other' }),
                ...(has('name only') &&
                  isMlCopilotUserRequest(sent) && {
                    project_id: undefined,
                    project_name: sent.project_name,
                  }),
              }
              lookup.receive({
                replay_page: {
                  conversation_id: conversationId,
                  messages: [
                    verified,
                    otherEdit ? edit(initialCode, savedCode) : secondEdit,
                  ].map(encodeReplayMessage),
                  next_cursor: 'many-more-pages',
                },
              })
              await vi.waitUntil(
                () => lookup.readyState === ControllableSetupWebSocket.CLOSED
              )
              await controller.waitForProjectEdits()
              expect(lookup.sentPayloads).toHaveLength(1)
              expect(peer.readyState).toBe(ControllableSetupWebSocket.OPEN)
              expect(
                controller.actor.getSnapshot().context.awaitingResponse
              ).toBe(true)
              const confirmed = !unidentified && !otherPrompt && !otherEdit
              expect(writes).toBe(confirmed ? 1 : 0)
              expect(fs.peekText(mainFile.path)).toBe(
                confirmed ? typed : initialCode
              )
              if (confirmed) {
                peer.receive(end)
                await controller.waitForProjectEdits()
                expect(writes).toBe(1)
                expect(ControllableSetupWebSocket.instances).toHaveLength(2)
                expect(controller.hasPendingWork.peek()).toBe(false)
              }
              return
            }
          }
          if (!replayed && !duplicate && !lateEcho && !unidentifiedEcho) {
            peer.receive(foundOnReconnect ? oldEnd : end)
          }
        } else if (has('lookup timeout'))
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
        const unconfirmed = has('unconfirmed')
        const repeatedBatch = has('repeated batch')
        const newerPage = has('newer page')
        const split = has('split')
        const delayedEnd = has('delayed completion')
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
          const queued = has('queued')
          if (queued) {
            activeProject.value = originalProject
            controller.sendOrQueue('Check the new file', undefined, [])
          }
          const request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          if (has('recheck timeout'))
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
            await controller.waitForProjectEdits()
            const sent = () =>
              peer.sentPayloads.some(
                (value: unknown) =>
                  value instanceof Uint8Array &&
                  isMlCopilotUserRequest(decode(value))
              )
            const queuedMessage = controller.queue.peek()[0]
            if (queuedMessage) controller.steer(queuedMessage.id)
            await new Promise((resolve) => setTimeout(resolve, 0))
            expect(sent()).toBe(false)
            expect(controller.queue.peek().map(({ text }) => text)).toEqual([
              'Check the new file',
            ])
            const acknowledge = controller.editWarning?.(conversationId)
            expect(acknowledge).toBeDefined()
            acknowledge?.()
            await vi.waitUntil(sent)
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
        if (unconfirmed && !has('queued')) {
          activeProject.value = originalProject
          expect(controller.editWarning?.('other')).toBeUndefined()
          const dismiss = controller.editWarning?.(conversationId)
          expect(dismiss).toBeDefined()
          dismiss?.()
          expect(controller.editWarning?.(conversationId)).toBeUndefined()
        }
        if (queuedFollowUp) {
          activeProject.value = originalProject
        }
        if ((repeated || queuedFollowUp) && !cancel) {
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
      }

      async function checkFirstEditAfterNewPrompt() {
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
            completed_at: has('timestamped')
              ? '2026-03-10T09:10:00Z'
              : undefined,
            whole_response: 'Done.',
          },
        }
        const local = has('with local edit')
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
        const split = has('split')
        const before = has('before setup') || has('timestamped')
        if (!split && !before) await setup()
        if (!has('timestamped')) {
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
      }

      async function checkFailedLiveWriteAfterCompletion() {
        const change = edit(initialCode, savedCode)
        const active = { ...request, project_id: 'local:' + path }
        peer.receive(active)
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        finishWrites.resolve(undefined)
        document.dispatch({ changes: { from: 0, insert: '// typing\n' } })
        expect(saving.state(document).peek().dirty).toBe(true)
        const warning = vi.spyOn(toast, 'error').mockReturnValue('notice')
        try {
          peer.receive(change)
          await controller.waitForProjectEdits()
          expect(warning).toHaveBeenCalledWith(
            expect.stringMatching(/bracket.*unsaved edits/i),
            expect.objectContaining({ id: expect.any(String) })
          )
        } finally {
          warning.mockRestore()
        }
        expect(writes).toBe(0)
        saving.adopt(document, document.contents.peek())
        const superseded = has('superseded')
        const other = has('other file')
        if (superseded || other) {
          peer.receive(
            edit(initialCode, typed, other ? part.name : mainFile.name)
          )
          await controller.waitForProjectEdits()
        }
        peer.receive(end)
        const next = has('after new user')
        if (next) peer.receive(secondRequest)
        if (has('with echo')) peer.receive(active)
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
      }

      async function checkFailedReplayOnSameSocket() {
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
      }

      async function checkSupersededEdit() {
        const foreign = has('other project')
        const manual = has('manual save')
        const multiple = has('multiple files')
        const deleted = has('deleted file')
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
          foreign || has('different prompt')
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
              ...(has('unfinished') ? [] : [end]),
            ].map(encodeReplayMessage),
          },
        })
        const setup = async () => {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        if (has('after setup')) await setup()
        if (!has('anonymous')) peer.receive(original)
        peer.receive(older)
        peer.receive(end)
        if (!has('after setup')) await setup()
        await controller.waitForProjectEdits()
        expect(writes).toBe(multiple || foreign ? 1 : 0)
        if (deleted) expect(fs.peekText(part.path)).toBeUndefined()
        if (!deleted)
          expect(await readTextFile(operations, mainFile.path)).toBe(
            foreign && !manual ? savedCode : typed
          )
        if (multiple)
          expect(await readTextFile(operations, part.path)).toBe(savedCode)
      }

      async function checkReplayEdits() {
        const unfinished = has('unfinished')
        const resume = has('after resume')
        // A peer needs an explicit project. An ID-less replay can instead
        // identify our own submission, even without a live prompt echo.
        const active = {
          ...request,
          correlation_id:
            resume || has('retained prompt')
              ? originalId
              : request.correlation_id,
          project_id:
            has('no ownership') || has('retained prompt')
              ? undefined
              : 'local:' + path,
        }
        const sameFile = has('same file')
        const pending = has('pending')
        const changes = [
          edit(initialCode, savedCode),
          edit(initialCode, typed, sameFile ? mainFile.name : part.name),
        ]
        if (has('three'))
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
        if (has('reversed')) changes.reverse()
        if (!has('anonymous')) peer.receive(active)
        for (const change of changes) {
          peer.receive(change)
          if (has('split') && change === changes[0]) await setup()
          if (!pending) await controller.waitForProjectEdits()
        }
        peer.receive(end)
        if (unfinished && !has('split')) await setup()
        await controller.waitForProjectEdits()
        if (has('no ownership')) {
          expect(writes).toBe(0)
          expect(await readTextFile(operations, mainFile.path)).toBe(
            initialCode
          )
          expect(await readTextFile(operations, part.path)).toBe(initialCode)
          expect(controller.hasPendingWork.peek()).toBe(false)
          return
        }
        expect(await readTextFile(operations, mainFile.path)).toBe(
          sameFile ? typed : savedCode
        )
        expect(await readTextFile(operations, part.path)).toBe(
          sameFile ? initialCode : typed
        )
        expect(writes).toBe(sameFile ? 1 : 2)
        expect(controller.hasPendingWork.peek()).toBe(false)
      }

      async function checkQueuedHistory() {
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
        const encoding = has('during encoding')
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
        const echo = has('older echo') || has('live peer')
        peer.receive(echo ? request : change)
        const request_id = await vi.waitUntil(
          () => controller.actor.getSnapshot().context.replayPageRequestId
        )
        if (!encoding) controller.sendOrQueue(text, undefined, [file])
        bytes.resolve(new ArrayBuffer(3))
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(sentPrompts).toEqual([])
        if (!encoding) expect(read).not.toHaveBeenCalled()
        if (has('timeout')) {
          controller.actor.send({
            type: ZookeeperManagerTransitions.ReplayPageTimeout,
            requestId: request_id,
          })
        } else if (has('long history')) {
          for (const id of ['older', 'oldest']) {
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                request_id:
                  controller.actor.getSnapshot().context.replayPageRequestId,
                messages: [{ ...request, correlation_id: id }, end].map(
                  encodeReplayMessage
                ),
                next_cursor: id,
              },
            })
          }
        } else if (has('live peer')) {
          peer.receive({ delta: { delta: 'Checking this part.' } })
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: [],
            },
          })
          expect(controller.actor.getSnapshot().context.awaitingResponse).toBe(
            true
          )
          expect(sentPrompts).toEqual([])
          peer.receive(end)
        } else
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              request_id,
              messages: [request, change, end].map(encodeReplayMessage),
            },
          })
        await expect
          .poll(() => sentPrompts)
          .toEqual([{ text, mainFile: echo ? initialCode : savedCode }])
        expect(writes).toBe(echo ? 0 : 1)
        expect(controller.queue.peek()).toHaveLength(0)
      }

      async function checkDuplicateAfterCompletion() {
        const active = { ...request, project_id: 'local:' + path }
        const old = edit(initialCode, savedCode)
        const current = edit(savedCode, typed)
        const next = has('after new user')
        const events = [
          ...(has('without prompt') ? [] : [active]),
          old,
          current,
          end,
          ...(next ? [secondRequest] : []),
          ...(has('with echo') ? [active] : []),
          old,
        ]
        const cut = has('before first')
          ? 1
          : has('before last')
            ? 2
            : has('split')
              ? 4
              : events.length
        if (has('without prompt')) {
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              messages: [encodeReplayMessage(active)],
            },
          })
        }
        const pending = has('pending')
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
      }

      async function checkDelayedEditAfterDuplicateCompletion() {
        const local = has('local')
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
        const split = has('split')
        const before = has('before setup')
        if (!split && !before) await setup()
        if (has('during lookup'))
          controller.actor.send({
            type: ZookeeperManagerTransitions.ReplayPageFetch,
          })
        if (has('with echo')) peer.receive(secondRequest)
        peer.receive(completed)
        if (split) await setup()
        peer.receive(foreign)
        if (before) await setup()
        await controller.waitForProjectEdits()
        expect(writes).toBe(0)
        if (has('intermediate page')) {
          const exhausted = has('exhausted')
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
            next_cursor: has('intermediate page')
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
      }

      async function checkStalePromptOnOlderPage() {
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
        const during = has('during lookup')
        const later = has('after setup') || during
        if (later) await setup()
        if (during)
          controller.actor.send({
            type: ZookeeperManagerTransitions.ReplayPageFetch,
          })
        const split = has('split')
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
      }

      async function checkAnswerDuringSetup() {
        const mixed = has('mixed project edits')
        const afterResume = has('after resume')
        const split = has('split')
        const reverse = has('reverse')
        const withEdit = mixed || has('new run')
        const older = { ...request, project_id: 'local:other' }
        const active = {
          ...secondRequest,
          correlation_id: originalId,
          project_id: 'local:' + path,
        }
        const foreign = edit(initialCode, 'foreign = 42\n')
        foreign.tool_output.result.zookeeper_edit_patch.run_id =
          crypto.randomUUID()
        const identical = has('identical text')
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
                id: has('distinct text') ? undefined : crypto.randomUUID(),
                whole_response: 'Current result.',
              },
            }
        const current = edit(initialCode, typed)
        const initial = has('known current run')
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
        if (has('with echo')) peer.receive(active)
        if (has('after old edit') || reverse) peer.receive(foreign)
        if (withEdit) peer.receive(current)
        if (split) await setup()
        if (mixed && !reverse) {
          if (has('old run'))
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
      }

      async function checkEditsAfterResume() {
        const history = has('history')
        const firstEdit = has('first edit')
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
        const staleEcho = has('stale echo') || has('late stale echo')
        const previous = { ...request, project_id: 'local:other' }
        const lateEcho = has('late stale echo')
        const completionOnly = has('before completion')
        const foreignEdit = has('foreign edit')
        const oldCompletion = has('old completion')
        const identical = has('identical')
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
        const afterProgress = has('after progress')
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
              has('activity')
                ? { activity: { kind: 'commentary', text: 'Checking' } }
                : has('reasoning')
                  ? { reasoning: { type: 'text', content: 'Checking' } }
                  : { delta: { delta: 'Updated.' } }
            )
          const queued = has('and queue')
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
        if (has('failed history')) {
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
        if (has('older run')) {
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
        if (has('new run'))
          current.tool_output.result.zookeeper_edit_patch.run_id =
            crypto.randomUUID()
        if (!afterProgress) peer.receive(current)
        await controller.waitForProjectEdits()
        expect(await readTextFile(operations, mainFile.path)).toBe(typed)
        expect(
          controller.actor.getSnapshot().context.replayPageRequestId
        ).toBeUndefined()
        const stalePatch = has('stale patch')
        peer.receive(
          has('new run') && !stalePatch ? edit(typed, savedCode) : old
        )
        peer.receive(end)
        await controller.waitForProjectEdits()
        expect(writes).toBe(firstEdit ? 2 : 3)
        expect(await readTextFile(operations, mainFile.path)).toBe(
          stalePatch ? typed : savedCode
        )
        expect(controller.hasPendingWork.peek()).toBe(false)
      }

      async function checkNewerPromptAfterReplay() {
        const earlier = { ...request, project_id: 'local:' + path }
        const timed = has('timestamped')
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
          ...(has('without echo') ? [] : [earlier, priorEnd]),
          current,
          edit(initialCode, savedCode),
          latestEnd,
        ]
        const cut = has('before user')
          ? 0
          : has('after user')
            ? 1
            : has('after completion')
              ? 2
              : frames.length
        for (const frame of frames.slice(0, cut)) peer.receive(frame)
        finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        if (has('unavailable')) {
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
        const queued = has('queued')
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
        if (has('unavailable')) {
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
      }

      async function checkDualReplay() {
        const resumed = has('resumed')
        const foreign = has('foreign first')
        const anonymous = has('anonymous')
        const split = has('split')
        const noEcho = has('no echo') || split
        const first = {
          ...request,
          project_id: foreign ? 'local:other' : 'local:' + path,
        }
        const second = {
          ...secondRequest,
          correlation_id: resumed ? originalId : secondRequest.correlation_id,
          project_id: foreign ? 'local:' + path : 'local:other',
        }
        if (has('progress page')) {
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
          if (has('before setup')) delayedReply()
          finishSetup()
          const request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          if (has('after setup')) delayedReply()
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
        const between = has('anonymous three')
          ? [{ ...first, correlation_id: 'middle', content: 'Middle' }, end]
          : []
        // The server starts a new edit run for each user prompt.
        const firstEdit = edit(initialCode, savedCode)
        firstEdit.tool_output.result.zookeeper_edit_patch.run_id =
          crypto.randomUUID()
        const frames = [first, firstEdit, end, ...between, second]
        const boundary =
          between.length || has('older') ? frames.length - 1 : paged ? 1 : 0
        peer.receive({
          replay_page: {
            conversation_id: conversationId,
            messages: frames.slice(boundary).map(encodeReplayMessage),
            next_cursor: paged ? 'first' : undefined,
          },
        })
        const live = anonymous ? frames.slice(1) : frames
        const delivery = noEcho ? live.slice(0, -1) : live
        const cut = has('before user')
          ? 0
          : has('after user')
            ? 1
            : has('after edit')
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
        const earlyCompletion = has('early completion')
        if (earlyCompletion) {
          peer.receive(edit(initialCode, typed))
          peer.receive(end)
        }
        if (has('reconnect')) {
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
          if (has('two pages')) {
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
                .slice(0, has('two pages') ? boundary - 1 : boundary)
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
      }

      async function checkAcknowledgedEdits() {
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
          has('failed write') && has('across prompts')
            ? initialCode
            : savedCode,
          typed
        )
        const failed = has('failed write')
        const twoFiles = has('to two files')
        if (twoFiles) {
          const extra = edit(initialCode, savedCode, part.name).tool_output
            .result
          Object.assign(old.tool_output.result.outputs, extra.outputs)
          old.tool_output.result.zookeeper_edit_patch.changed_files.push(
            ...extra.zookeeper_edit_patch.changed_files
          )
        }
        const between = has('across prompts') ? [end, secondRequest] : []
        if (between.length)
          updated.tool_output.result.zookeeper_edit_patch.run_id =
            crypto.randomUUID()
        const active = has('active turn')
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
        const intentional = has('intentionally')
        const afterSetup = has('after setup')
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
        if (!has('without echo')) peer.receive(original)
        const split = has('split')
        if (split) {
          finishSetup()
          await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        }
        if (has('reversed')) peer.receive(updated)
        peer.receive(old)
        const freshEdits = has('with fresh edits')
        if (freshEdits) {
          peer.receive(edit(typed, initialCode))
          peer.receive(old)
        }
        if (failed && !has('without echo')) {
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
      }

      async function checkRetryOverlap() {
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
        if (has('missing prompt')) {
          const warning = vi.spyOn(toast, 'error').mockReturnValue('notice')
          try {
            const current = { ...original, correlation_id: originalId }
            const older = has('after paging')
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
              expect.stringContaining(
                'Could not verify the interrupted edits in bracket'
              ),
              { id: expect.stringContaining(conversationId) }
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
        const echo = has('echo')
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
      }

      async function checkEditsDuringSetup() {
        if (paged) {
          peer.receive({
            replay_page: {
              conversation_id: conversationId,
              messages: [encodeReplayMessage({ delta: { delta: 'start' } })],
              next_cursor: 'prompt',
            },
          })
        } else if (!has('without new prompt')) {
          if (has('ID on live prompt only')) {
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                messages: [
                  {
                    ...request,
                    project_id: undefined,
                    project_name: mismatch ? 'other' : 'bracket',
                  },
                  edit(initialCode, savedCode),
                ].map(encodeReplayMessage),
              },
            })
          } else if (has('replay'))
            peer.receive({
              replay_page: {
                conversation_id: conversationId,
                messages: [encodeReplayMessage(request)],
              },
            })
          else peer.receive(request)
        }
        if (has('after setup')) {
          finishSetup()
          await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
        }
        if (has('known prompt')) peer.receive(request)
        receiveEdit(initialCode, savedCode, peer)
        if (twoPrompts) {
          peer.receive(end)
          peer.receive(secondRequest)
        }
        receiveEdit(
          initialCode,
          typed,
          peer,
          repeat ? mainFile.name : part.name
        )
        if (has('repeated replay')) receiveEdit(initialCode, savedCode, peer)
        if (three) receiveEdit(initialCode, savedCode, peer, cover.name)
        const completed = has('completion') || mismatch || fresh || paged
        if (completed && !delayed) peer.receive(end)
        if (has('dropped setup')) {
          if (has('refreshed'))
            controller.updateAuthToken('refreshed-test-token')
          else peer.closeWithCode(1006)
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
              messages: [
                edit(initialCode, savedCode),
                edit(initialCode, typed, part.name),
                end,
              ].map(encodeReplayMessage),
              next_cursor: 'prompt',
            },
          })
        }
        if (!has('after setup')) finishSetup()
        await vi.waitUntil(() => controller.actor.getSnapshot().context.ws)
        if (!completed) peer.receive(end)
        if (paged) {
          expect(writes).toBe(0)
          let request_id = await vi.waitUntil(
            () => controller.actor.getSnapshot().context.replayPageRequestId
          )
          if (has('cancel')) {
            expect(controller.isResumingInterruptedTurn.peek()).toBe(true)
            controller.cancel()
          }
          const reconnect = has('reconnect')
          if (has('timeout') || has('load failure') || reconnect) {
            if (has('repeated cursor')) {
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
            } else if (has('load failure')) {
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
              if (has('editor rebind')) {
                rebound = controller.rebindEditor(kclManager)
                await Promise.resolve()
              }
              controller.reconnect()
              if (has('setup failure')) {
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
                peer.sentPayloads.includes(
                  JSON.stringify({ type: 'list_modes' })
                )
              )
              const records: unknown[] = []
              if (separateDrops && attempt === 2) {
                peer.receive({
                  replay_page: {
                    conversation_id: conversationId,
                    messages: [
                      encodeReplayMessage({ delta: { delta: 'Next' } }),
                    ],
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
              if (!delayed && (!redelivery || has('overlapping')))
                records.push(
                  edit(initialCode, typed, repeat ? mainFile.name : part.name)
                )
              if (has('repeated replay'))
                records.push(edit(initialCode, savedCode))
              if (three && has('overlapping'))
                records.push(edit(initialCode, savedCode, cover.name))
              if (separateDrops) records.push(end, secondRequest, secondEdit)
              peer.receive({
                replay_page: {
                  conversation_id: conversationId,
                  messages: (redelivery || delayed || has('repeated live')
                    ? records
                    : [...records, end]
                  ).map(encodeReplayMessage),
                  next_cursor: 'retry-prompt',
                },
              })
              if (has('repeated live')) {
                receiveEdit(initialCode, savedCode, peer)
                peer.receive(end)
              }
              if (redelivery) {
                receiveEdit(initialCode, typed, peer, part.name)
                if (has('progress'))
                  peer.receive({ delta: { delta: 'And the cover' } })
                if (three) receiveEdit(initialCode, savedCode, peer, cover.name)
                peer.receive(end)
              }
              finishSetup()
            }
            if (reconnect) {
              const twice = has('twice')
              await recover(2, twice || has('redelivery'))
              if (twice || separateDrops) {
                await vi.waitUntil(
                  () =>
                    controller.actor.getSnapshot().context.replayPageRequestId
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
            if (has('extra page')) {
              peer.receive({
                replay_page: {
                  conversation_id: conversationId,
                  request_id,
                  messages: [
                    encodeReplayMessage({ delta: { delta: 'Older' } }),
                  ],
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
          if (has('superseded')) {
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
      }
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
    if (has('silent peer')) vi.useRealTimers()
    previous.resolve(undefined)
    finishWrites.resolve(undefined)
    await controller.dispose()
    if (migration)
      localStorage.removeItem(`zookeeper.migrationOriginals.${conversationId}`)
    localStorage.removeItem(`zookeeper.migrationRestoreCandidate.${path}`)
    vi.unstubAllGlobals()
    projects.closeProject()
    await registry.dispose()
    await scheduler.dispose()
  }
}
