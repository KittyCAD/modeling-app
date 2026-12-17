import { useState } from 'react'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import styles from './Integrations.module.css'

interface Guide {
  label: string
  icon: CustomIconName
  title: string
  href: string
  steps: {
    text: string
    snippet?: string
    link?: { label: string; href: string }
  }[]
}

const guides: Guide[] = [
  {
    label: 'AI assistant',
    icon: 'sparkles',
    title: 'Connect Zoo with MCP',
    href: 'https://zoo.dev/docs/developer-tools/mcp',
    steps: [
      {
        text: "Generate a token in API tokens. Set ZOO_API_TOKEN in your assistant's environment and pass it through to the server.",
      },
      {
        text: 'With uv installed, add a local MCP server named Zoo. Use uvx as the command and zoo-mcp as its argument.',
        snippet: 'uvx zoo-mcp',
        link: {
          label: 'Install uv',
          href: 'https://docs.astral.sh/uv/getting-started/installation/',
        },
      },
      {
        text: 'Restart your assistant and ask it to list the available Zoo tools.',
      },
    ],
  },
  {
    label: 'Terminal',
    icon: 'command',
    title: 'Use the Zoo CLI',
    href: 'https://zoo.dev/docs/developer-tools/cli/manual',
    steps: [
      {
        text: 'Install the Zoo CLI for your platform and check the version.',
        snippet: 'zoo version',
        link: {
          label: 'Download CLI',
          href: 'https://github.com/KittyCAD/cli/releases',
        },
      },
      { text: 'Sign in with your Zoo account.', snippet: 'zoo auth login' },
      { text: 'Verify the active account.', snippet: 'zoo auth status' },
    ],
  },
  {
    label: 'Editor',
    icon: 'code',
    title: 'Set up KCL language support',
    href: 'https://github.com/KittyCAD/modeling-app/tree/main/rust/kcl-language-server#vscode',
    steps: [
      {
        text: 'In VS Code, install the KittyCAD Language Server from the Marketplace or run this command.',
        snippet: 'code --install-extension KittyCAD.kcl-language-server',
        link: {
          label: 'VS Code extension',
          href: 'https://marketplace.visualstudio.com/items?itemName=KittyCAD.kcl-language-server',
        },
      },
      { text: 'Open a .kcl file and check that KCL completions appear.' },
      {
        text: 'Using another editor? Install the KCL language server and configure its LSP launch command.',
        snippet: 'kcl-language-server server --stdio',
        link: {
          label: 'Other editors',
          href: 'https://github.com/KittyCAD/modeling-app/tree/main/rust/kcl-language-server#neovim',
        },
      },
    ],
  },
]

function GuideLink({ label, href }: { label: string; href: string }) {
  return (
    <a
      className={styles.guide}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={openExternalBrowserIfDesktop(href)}
    >
      {label}
      <CustomIcon
        name="arrowRight"
        className="w-3.5 h-3.5 -rotate-45"
        aria-hidden
      />
    </a>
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
          title="Copy command"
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
        <span role="alert">Select the command and copy it manually.</span>
      )}
    </>
  )
}

export function IntegrationsArea() {
  const [guide, select] = useState(guides[0])
  return (
    <div className={styles.area} data-reading-surface>
      <div className={styles.content}>
        <div role="group" aria-label="Integration" className={styles.choices}>
          {guides.map((item) => (
            <button
              type="button"
              className={styles.choice}
              key={item.label}
              aria-pressed={item === guide}
              onClick={() => select(item)}
            >
              <CustomIcon
                name={item.icon}
                className="w-4 h-4 shrink-0"
                aria-hidden
              />
              {item.label}
            </button>
          ))}
        </div>
        <div key={guide.label} className={styles.detail}>
          <div className={styles.title}>
            <h3 className="m-0 text-base font-semibold">{guide.title}</h3>
            <GuideLink label="Setup guide" href={guide.href} />
          </div>
          <ol className={styles.steps}>
            {guide.steps.map((step) => (
              <li key={step.text} className={styles.step}>
                <div>
                  {step.text} {step.link && <GuideLink {...step.link} />}
                  {step.snippet && <Snippet command={step.snippet} />}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  )
}
