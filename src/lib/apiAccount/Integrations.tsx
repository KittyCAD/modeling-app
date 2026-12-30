import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useId, useState } from 'react'
import { useApp } from '@src/lib/boot'
import { receivesShortcut } from '@src/lib/apiAccount/placement'
import type { GlobalAreaProps } from '@src/lib/workspaces/registry/contract'
import { apiShortcut } from '@src/lib/apiAccount/navigation'
import { routerService } from '@src/lib/navigation/registry/contract'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { External } from '@src/lib/apiAccount/External'
import styles from './Integrations.module.css'

export type SetupGuide = 'mcp' | 'cli' | 'lsp'

interface Guide {
  id: SetupGuide
  label: 'AI assistant' | 'Terminal' | 'Editor'
  icon: CustomIconName
  title: string
  href: string
  steps: {
    title: string
    text: string
    alternate?: boolean
    fields?: [string, string][]
    snippet?: string
    link?: { label: string; href: string }
  }[]
}

const guides: Guide[] = [
  {
    id: 'mcp',
    label: 'AI assistant',
    icon: 'sparkles',
    title: 'Zoo MCP',
    href: 'https://zoo.dev/docs/developer-tools/mcp',
    steps: [
      {
        title: 'Add Zoo to chat',
        text: 'In your assistant’s MCP settings, add a local server named Zoo.',
        link: {
          label: 'Install uv',
          href: 'https://docs.astral.sh/uv/getting-started/installation/',
        },
        snippet: 'uvx zoo-mcp',
        fields: [
          ['Command', 'uvx'],
          ['Arguments', 'zoo-mcp'],
        ],
      },
      {
        title: 'Add your API token',
        text: 'Create a key in API tokens. Keep the key out of chat. Add it to the server’s environment variables and restart your assistant.',
        fields: [
          ['Name', 'ZOO_API_TOKEN'],
          ['Value', 'Your private key'],
        ],
      },
      {
        title: 'Test the connection',
        text: 'Ask this in chat. Your assistant should list Zoo’s tools. Design jobs may cost money.',
        snippet: 'Which Zoo tools can you use?',
      },
    ],
  },
  {
    id: 'cli',
    label: 'Terminal',
    icon: 'command',
    title: 'Zoo CLI',
    href: 'https://zoo.dev/docs/developer-tools/cli/manual',
    steps: [
      {
        title: 'Install the Zoo CLI',
        text: 'Check the installed version in Terminal or PowerShell.',
        snippet: 'zoo version',
        link: {
          label: 'Download CLI',
          href: 'https://github.com/KittyCAD/cli/releases',
        },
      },
      {
        title: 'Sign in',
        text: 'Run this command and sign in with your Zoo account.',
        snippet: 'zoo auth login',
      },
      {
        title: 'Check your account',
        text: 'Confirm that the CLI shows your Zoo account.',
        snippet: 'zoo auth status',
      },
    ],
  },
  {
    id: 'lsp',
    label: 'Editor',
    icon: 'code',
    title: 'KCL in VS Code',
    href: 'https://github.com/KittyCAD/modeling-app/tree/main/rust/kcl-language-server#vscode',
    steps: [
      {
        title: 'Install the extension',
        text: 'Install from the Marketplace or run this command in a terminal.',
        snippet: 'code --install-extension KittyCAD.kcl-language-server',
        link: {
          label: 'VS Code extension',
          href: 'https://marketplace.visualstudio.com/items?itemName=KittyCAD.kcl-language-server',
        },
      },
      {
        title: 'Check suggestions',
        text: 'Open a .kcl file and type “extr”. Look for “extrude” in the suggestions.',
      },
      {
        title: 'Other editors',
        alternate: true,
        text: 'If your editor supports language servers, install the KCL language server and use this startup command.',
        snippet: 'kcl-language-server server --stdio',
        link: {
          label: 'Neovim setup',
          href: 'https://github.com/KittyCAD/modeling-app/tree/main/rust/kcl-language-server#neovim',
        },
      },
    ],
  },
]

function Bracket({ mesh }: { mesh: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 130 94" className={styles.part}>
      <g strokeLinejoin="round" strokeWidth="1.2">
        <path d="M6 53 79 81V89L6 61Z" fill="#567da9" stroke="#719ac7" />
        <path d="M44 4 51 0 124 26 117 30Z" fill="#d9efff" stroke="#d9efff" />
        <path d="M44 4 117 30V57L44 31Z" fill="#7fa7d3" stroke="#afcff0" />
        <path d="M6 53 44 31 117 57 79 81Z" fill="#b5d8f6" stroke="#deeffc" />
        <path
          d="M79 81 117 57V30L124 26V60L79 89Z"
          fill="#42628e"
          stroke="#789dca"
        />
        {mesh && (
          <path
            d="M6 53 117 57 44 4M44 31 79 81 124 60 117 30M6 53 79 89M44 31 117 30"
            stroke="#34587d"
            opacity=".65"
            fill="none"
          />
        )}
        {[
          [40, 51],
          [81, 66],
        ].map(([x, y]) => (
          <g key={x} transform={`translate(${x} ${y})`}>
            <ellipse rx="10" ry="5.6" fill="#637fa2" stroke="#eff9ff" />
            <ellipse cy="1.2" rx="8.6" ry="4" fill="#263951" />
          </g>
        ))}
      </g>
    </svg>
  )
}

function Example({ label }: { label: Guide['label'] }) {
  const assistant = label === 'AI assistant'
  const editor = label === 'Editor'
  return (
    <div className={styles.diagram}>
      <div className={styles.visual}>
        {assistant ? (
          <span className={styles.bubble}>Make a bracket with two holes.</span>
        ) : editor ? (
          <span className={styles.typing}>
            extr
            <span aria-hidden />
          </span>
        ) : (
          <svg aria-hidden viewBox="0 0 58 66" className={styles.file}>
            <path
              d="M9 2H33L49 18V59Q49 64 44 64H9Q4 64 4 59V7Q4 2 9 2Z"
              fill="currentColor"
              fillOpacity=".08"
              stroke="currentColor"
              strokeWidth="2"
            />
            <path
              d="M33 2V18H49M14 25H27M14 32H38"
              stroke="currentColor"
              fill="none"
              strokeWidth="2"
            />
            <rect x="14" y="39" width="43" height="19" rx="4" fill="#3869d6" />
            <text
              x="35"
              y="53"
              fill="white"
              fontSize="13"
              fontWeight="600"
              textAnchor="middle"
            >
              KCL
            </text>
          </svg>
        )}
      </div>
      <span className={styles.arrow} aria-hidden />
      <div className={styles.visual}>
        {editor ? (
          <span className={styles.completion}>
            <span aria-hidden>ƒ</span> extrude
          </span>
        ) : (
          <Bracket mesh={!assistant} />
        )}
      </div>
      <span>
        {assistant
          ? 'Codex or Claude'
          : editor
            ? 'Type in VS Code'
            : 'bracket.kcl'}
      </span>
      <span>
        {assistant
          ? 'Editable part'
          : editor
            ? 'KCL suggestion'
            : 'STL for printing'}
      </span>
    </div>
  )
}

function Snippet({ command }: { command: string }) {
  const [state, setState] = useState<'ready' | 'copied' | 'failed'>('ready')
  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setState('copied')
    } catch {
      setState('failed')
    }
  }
  return (
    <>
      <div className={styles.snippet}>
        <code>{command}</code>
        <button
          type="button"
          className={styles.copy}
          aria-label={'Copy ' + command}
          title="Copy"
          onClick={() => void copy()}
          onBlur={() => setState('ready')}
        >
          <CustomIcon
            name={state === 'copied' ? 'checkmark' : 'clipboard'}
            className="h-4 w-4"
            aria-hidden
          />
          <span aria-live="polite">
            {state === 'copied' ? 'Copied' : 'Copy'}
          </span>
        </button>
      </div>
      {state === 'failed' && (
        <span role="alert">Select the text and copy it manually.</span>
      )}
    </>
  )
}

export function IntegrationsPanel({ placement }: GlobalAreaProps) {
  useSignals()
  const { registry } = useApp()
  const { guide, key } = apiShortcut(registry.required(routerService))
  const target = receivesShortcut(placement, 'api.integrations')
  return (
    <IntegrationsArea requestedGuide={target ? guide : null} requestKey={key} />
  )
}

export function IntegrationsArea({
  requestedGuide,
  requestKey,
}: {
  requestedGuide?: string | null
  requestKey?: string
}) {
  const requested = guides.find((item) => item.id === requestedGuide)
  const [guide, select] = useState(requested ?? guides[0])
  // A command can target this same tab again after a manual selection.
  useEffect(() => {
    if (requested) select(requested)
  }, [requested, requestKey])
  const group = useId()
  return (
    <div className={styles.area} data-reading-surface>
      <div className={styles.content}>
        <div role="group" aria-label="Integration" className={styles.choices}>
          {guides.map((item) => (
            <button
              type="button"
              className={styles.choice}
              key={item.label}
              aria-pressed={item.id === guide.id}
              aria-label={item.label}
              onClick={() => select(item)}
            >
              <CustomIcon
                name={item.icon}
                className="w-4 h-4 shrink-0"
                aria-hidden
              />
              <span>
                {item.label === 'AI assistant' ? (
                  <>
                    AI<span> assistant</span>
                  </>
                ) : (
                  item.label
                )}
              </span>
            </button>
          ))}
        </div>
        <div className={styles.detail} key={guide.label}>
          <Example label={guide.label} />
          <div className={styles.title}>
            <h3>{guide.title}</h3>
            <External href={guide.href}>Setup guide</External>
          </div>
          <div className={styles.steps}>
            {guide.steps.map((step, index) => (
              <details
                key={step.title}
                name={group}
                onToggle={({ currentTarget }) => {
                  if (currentTarget.open) {
                    currentTarget.scrollIntoView?.({
                      block: 'nearest',
                      inline: 'nearest',
                    })
                  }
                }}
              >
                <summary>
                  <span aria-hidden>{step.alternate ? '?' : index + 1}</span>
                  {step.title}
                  <CustomIcon
                    name="caretDown"
                    aria-hidden
                    className="w-5 h-5"
                  />
                </summary>
                <div className={styles.instructions}>
                  {step.link && (
                    <External href={step.link.href}>{step.link.label}</External>
                  )}
                  <p>{step.text}</p>
                  {step.snippet && <Snippet command={step.snippet} />}
                  {step.fields && (
                    <dl className={styles.fields}>
                      {step.fields.map(([label, value]) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              </details>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
