import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

function git(args, input) {
  const result = spawnSync('git', args, {
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) {
    throw result.error
  }
  if (args[0] === 'grep' && result.status === 1) {
    return ''
  }
  if (result.status !== 0) {
    throw new Error(result.stderr || 'Git failed')
  }
  return result.stdout
}

const owner = (path) => path.match(/^src\/lib\/([^/]+)\//)?.[1]
const isTest = (path) => /(?:\.(?:spec|test)\.|\/__tests__\/)/.test(path)
const unique = (values) => [...new Set(values)].sort()

// A quoted module path is a lead for review. It may be a type, a comment,
// or a re-export. Keep both snapshots so removed consumers remain visible.
function references(revision, paths) {
  const modules = paths
    .filter(
      (path) =>
        owner(path) &&
        !isTest(path) &&
        /\.[jt]sx?$/.test(path) &&
        !/[\r\n]/.test(path)
    )
    .flatMap((path) => {
      const name = `@${path.replace(/\.[jt]sx?$/, '')}`
      return name.endsWith('/index') ? [name, name.slice(0, -6)] : [name]
    })
  if (!modules.length) {
    return []
  }
  const patterns = modules.flatMap((name) => [`'${name}'`, `"${name}"`])
  const matches = git(
    [
      'grep',
      '-z',
      '-l',
      '-F',
      '-f',
      '-',
      revision,
      '--',
      'src/lib/*.ts',
      'src/lib/*.tsx',
      'src/lib/*.js',
      'src/lib/*.jsx',
    ],
    `${patterns.join('\n')}\n`
  )
  return unique(
    matches
      .split('\0')
      .map((hit) => hit.slice(revision.length + 1))
      .filter((path) => !isTest(path))
      .map(owner)
      .filter(Boolean)
  )
}

const args = process.argv.slice(2)
const review = args[0] === '--review'
if (review) {
  args.shift()
}
if (!args.length || args.length > 2) {
  throw new Error('Expected BASE [HEAD]')
}
const resolve = (ref) =>
  git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim()
const head = resolve(args[1] ?? 'HEAD')
const base = git(['merge-base', resolve(args[0]), head]).trim()
const paths = git(['diff', '--no-renames', '--name-only', '-z', base, head])
  .split('\0')
  .filter(Boolean)
const concerns = unique(
  paths
    .filter((path) => !isTest(path))
    .map(owner)
    .filter(Boolean)
)
const outside = (revision) =>
  references(revision, paths).filter((name) => !concerns.includes(name))
const receipt = {
  base,
  head,
  changeSurface: { concerns, paths },
  potentialImpact: {
    otherConcernsReferencingChangedModulesByAlias: {
      base: outside(base),
      head: outside(head),
    },
  },
  observedImpact: null,
}
if (review) {
  console.log(
    readFileSync(new URL('./architecture-review.md', import.meta.url), 'utf8')
  )
}
console.log(JSON.stringify(receipt, null, 2))
