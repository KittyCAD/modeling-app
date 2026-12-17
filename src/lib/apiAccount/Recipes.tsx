import { useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { Link } from 'react-router-dom'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY } from '@src/lib/constants'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'
import {
  newWorkspaceTabHistory,
  recentProjectHref,
} from '@src/lib/workspaces/tabs'
import {
  assistantPrompt,
  type Playgrounds,
} from '@src/lib/apiAccount/playgrounds'
import { External } from '@src/lib/apiAccount/Examples'
import { recipes } from '@src/lib/apiAccount/recipeRequest'
import styles from './Playground.module.css'

const designPrompts = [
  'Show me this plate in editable KCL.',
  'How can I generate a family of sizes?',
]
const apiPrompts = [
  'Show me the API equivalent of what I just did.',
  'How do I automate this for 500 files?',
]

export function RecipesArea({ targets }: { targets: Playgrounds }) {
  useSignals()
  const { registry } = useApp()
  const target = targets.current
  const projects = registry.observe(homeProjectEntriesFacet).value
  const actions = registry.optional(homeProjectActionsService)
  const [selected, select] = useState('')
  const part = target?.id === 'design' ? targets.part : undefined
  const prompts = part ? designPrompts : apiPrompts
  const [selectedPrompt, setPrompt] = useState('')
  const prompt = prompts.includes(selectedPrompt) ? selectedPrompt : ''
  const [copied, setCopied] = useState('')
  const options = projects.filter(
    (p) =>
      actions?.canOpen(p, true) &&
      !actions.pendingActions.value.has(p.id) &&
      recentProjectHref(p)
  )
  const project = options.find((p) => p.id === selected)
  const href = project && recentProjectHref(project, 'project')
  const task = target?.label
  const draft = part
    ? assistantPrompt(
        part,
        prompt + ' Show the code for review without changing my project.'
      )
    : prompt +
      (task ? '\n\nTask: ' + task + '.' : '') +
      ' Use the Zoo API or CLI and show runnable code. Explain the steps without changing my project.'
  async function copyText() {
    try {
      await navigator.clipboard.writeText(draft)
      setCopied(draft)
    } catch {
      setCopied('error')
    }
  }
  return (
    <div className={styles.area} data-reading-surface>
      <div className={styles.recipes}>
        <div role="group" aria-label="Recipes" className={styles.choices}>
          {recipes.map((item) => (
            <button
              type="button"
              className={styles.recipe}
              key={item.id}
              disabled={!target}
              aria-pressed={target?.id === item.id}
              onClick={() => targets.select(item)}
            >
              {item.id === 'design' ? (
                <>
                  <svg
                    width="32"
                    height="32"
                    viewBox="-20 -20 40 40"
                    className="shrink-0 text-primary"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  >
                    <circle r="18" />
                    <circle r="7" />
                    {[0, 60, 120, 180, 240, 300].map((angle) => (
                      <circle
                        key={angle}
                        cx="13"
                        r="1.9"
                        transform={'rotate(' + angle + ')'}
                      />
                    ))}
                  </svg>
                  <span className="flex flex-col gap-0.5">
                    <strong>{item.label}</strong>
                    <span className="text-xs text-2">
                      From a part to a web app
                    </span>
                  </span>
                </>
              ) : (
                <>
                  <span className={styles.method} data-method={item.method}>
                    {item.method}
                  </span>
                  <span>{item.label}</span>
                </>
              )}
              <CustomIcon
                name="arrowRight"
                className="ml-auto h-4 w-4 shrink-0"
                aria-hidden
              />
            </button>
          ))}
        </div>
        {!target && (
          <p className="m-0 text-xs text-2">
            Open API Playground from the Area picker to run recipes.
          </p>
        )}
        <div className={styles.guides}>
          <strong>Guides</strong>
          <External href="https://zoo.dev/docs/developer-tools/tutorials/beginner-onboarding-js">
            Engine API
          </External>
          <External href="https://zoo.dev/docs/developer-tools/tutorials/beginner-onboarding-py">
            Agent API
          </External>
          <External href="https://zoo.dev/docs/developer-tools/file-format-api">
            File API
          </External>
        </div>
        <div className={styles.prompts}>
          <h3 className="m-0 flex items-center gap-1.5 text-sm font-semibold">
            <CustomIcon
              name="sparkles"
              className="h-4 w-4 text-primary"
              aria-hidden
            />
            Ask Zookeeper
          </h3>
          {prompts.map((text) => (
            <button
              type="button"
              key={text}
              className={styles.prompt}
              aria-pressed={text === prompt}
              onClick={() => {
                setPrompt(prompt === text ? '' : text)
                setCopied('')
              }}
            >
              {text}
            </button>
          ))}
          {prompt && (
            <>
              <p className="m-0 text-xs text-2">
                {part
                  ? 'The draft includes the current plate dimensions. '
                  : task
                    ? task + '. '
                    : ''}
                Open a project to review the draft in Zookeeper, or copy it to a
                chat.
              </p>
              {options.length > 0 && (
                <select
                  aria-label="Zookeeper project"
                  value={project?.id ?? ''}
                  onChange={(event) => select(event.target.value)}
                >
                  <option value="">Choose a project</option>
                  {options.map((p) => (
                    <option key={p.id} value={p.id}>
                      {getHomeProjectDisplayName(p)}
                    </option>
                  ))}
                </select>
              )}
              <div className={styles.row}>
                {href && (
                  <Link
                    className={styles.primary}
                    state={newWorkspaceTabHistory}
                    to={
                      href +
                      '&' +
                      new URLSearchParams({
                        [SEARCH_PARAM_ZOOKEEPER_PROMPT_KEY]: draft,
                      }).toString()
                    }
                  >
                    Open draft
                  </Link>
                )}
                <button
                  type="button"
                  className={styles.control}
                  onClick={() => void copyText()}
                >
                  {copied === draft ? 'Copied' : 'Copy prompt'}
                </button>
              </div>
              {copied === 'error' && (
                <textarea
                  readOnly
                  aria-label="Copy prompt manually"
                  value={draft}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
