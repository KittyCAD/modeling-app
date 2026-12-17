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
import type { Playgrounds } from '@src/lib/apiAccount/playgrounds'
import { recipes } from '@src/lib/apiAccount/recipeRequest'
import styles from './Playground.module.css'

const prompts = [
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
  const [prompt, setPrompt] = useState('')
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
  const draft =
    prompt +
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
              <span className={styles.method} data-method={item.method}>
                {item.method}
              </span>
              <span>{item.label}</span>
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
                {task ? task + '. ' : ''}Open a project to review the draft in
                Zookeeper, or copy it to a chat.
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
