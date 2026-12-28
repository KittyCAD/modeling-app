import postcss from 'postcss'
import {
  exceptionFor,
  propertyName,
  staticValue,
} from './performance-policy.mjs'

const timePattern = /^(-?(?:\d+(?:\.\d*)?|\.\d+))(ms|s)$/
const timingProperty = /^(?:animation|transition)(?:-duration|-delay)?$/
const normalizeProperty = (name) =>
  name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

function time(value) {
  if (value === '0') return 0
  const match = value.match(timePattern)
  return match ? Number(match[1]) * (match[2] === 's' ? 1000 : 1) : undefined
}

// Only a known duration can be excepted for an activity indicator. A delay
// or an unknown time is always invalid, even alongside a long animation.
function durationProblem(ms, count) {
  if (!Number.isFinite(ms) || ms < 0 || Number.isNaN(count) || count < 0)
    return 'invalid'
  if (ms > 100 || count === Infinity || ms * count > 100) return 'long'
}

function iterationCount(value) {
  if (value === 'infinite') return Infinity
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : NaN
}

function cssProblem(property, value, counts = [1]) {
  if (typeof value !== 'string' && typeof value !== 'number') return 'invalid'
  if (/\b(?:(?:var|calc|env)\(|(?:inherit|revert|revert-layer)\b)/.test(value))
    return 'invalid'
  const animation = property.startsWith('animation')
  if (animation && counts.some(Number.isNaN)) return 'invalid'
  let problem
  for (const [index, entry] of postcss.list.comma(String(value)).entries()) {
    if (property.endsWith('-delay')) {
      if (time(entry) !== 0) return 'invalid'
      continue
    }
    let count = animation ? counts[index % counts.length] : 1
    let ms = time(entry)
    if (property === 'animation' || property === 'transition') {
      if (entry === 'none') continue
      const words = postcss.list.space(entry)
      const times = words.filter(
        (word) => timePattern.test(word) || word === '0'
      )
      if (times.length > 2 || (times.length === 2 && time(times[1]) !== 0))
        return 'invalid'
      ms = times.length ? time(times[0]) : 0
      if (animation) {
        const explicit = words.find((word) =>
          /^(?:infinite|\d+(?:\.\d*)?|\.\d+)$/.test(word)
        )
        if (explicit !== undefined) count = iterationCount(explicit)
      }
    }
    const issue = durationProblem(ms, count)
    if (issue === 'invalid') return issue
    if (issue) problem = issue
  }
  return problem
}

function isClassText(node) {
  const classProp = /className$|^(?:enter|leave)(?:From|To)?$/i
  for (let owner = node.parent; owner; owner = owner.parent) {
    if (owner.type === 'JSXAttribute') return classProp.test(owner.name.name)
    if (owner.type === 'Property' && classProp.test(propertyName(owner)))
      return true
    if (
      owner.type === 'CallExpression' &&
      /^(?:cn|clsx|classNames|twMerge|cva)$/.test(owner.callee.name)
    )
      return true
    if (owner.type === 'VariableDeclarator' && owner.id.type === 'Identifier')
      return /class(?:es|names)?$/i.test(owner.id.name)
  }
  return false
}

function utilityProblem(token, classes, classText) {
  const utility = token.replace(/^(?:[^\[\]\s]+:)+/, '').replace(/^!/, '')
  const timing = utility.match(/^(duration|delay)-(.*)$/)
  if (timing) {
    const [, kind, raw] = timing
    const ms = /^\d+$/.test(raw)
      ? Number(raw)
      : raw.startsWith('[') && raw.endsWith(']')
        ? time(raw.slice(1, -1))
        : undefined
    if (kind === 'delay') return ms === 0 ? undefined : 'invalid'
    return durationProblem(ms, 1)
  }
  if (
    classText &&
    /^transition(?:-(?:all|colors|opacity|shadow|transform|\[.+\]))?$/.test(
      utility
    )
  ) {
    // Tailwind defaults to 150ms unless overridden in this variant or globally.
    const variant = token.slice(0, -utility.length).replace(/!$/, '')
    const overridden = classes.some((value) =>
      /^!?duration-(?:0|75|100|\[(?:0|[\d.]+(?:ms|s))\])$/.test(
        value.startsWith(variant) ? value.slice(variant.length) : value
      )
    )
    return overridden ? undefined : 'long'
  }
  if (utility.startsWith('animate-[') && utility.endsWith(']'))
    return cssProblem('animation', utility.slice(9, -1).replaceAll('_', ' '))
  if (classText && utility.startsWith('animate-') && utility !== 'animate-none')
    return 'long'
  const arbitrary = utility.match(/^\[([^:]+):(.+)\]$/)
  if (arbitrary && timingProperty.test(arbitrary[1]))
    return cssProblem(arbitrary[1], arbitrary[2].replaceAll('_', ' '))
}

function webAnimationProblem(sourceCode, options) {
  if (options?.type !== 'ObjectExpression')
    return durationProblem(staticValue(sourceCode, options), 1)
  const timing = new Map([
    ['iterations', 1],
    ['delay', 0],
    ['endDelay', 0],
  ])
  for (const property of options.properties) {
    if (property.type !== 'Property') return 'invalid'
    const name = propertyName(property)
    if (typeof name !== 'string') return 'invalid'
    timing.set(name, staticValue(sourceCode, property.value))
  }
  const count = timing.get('iterations')
  if (
    !Number.isFinite(count) ||
    timing.get('delay') !== 0 ||
    timing.get('endDelay') !== 0
  )
    return 'invalid'
  return durationProblem(timing.get('duration'), count)
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      timing:
        '{{property}} must have a known total duration <=100ms and zero delay. Only functional activity indicators may use a single-site, reasoned exception.',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode
    const claimed = new Map()
    const report = (node, property, problem) => {
      if (!problem) return
      if (
        problem === 'long' &&
        exceptionFor(sourceCode, node, claimed, 'activity-indicator')
      )
        return
      context.report({ node, messageId: 'timing', data: { property } })
    }
    const checkClass = (node, value, classText = isClassText(node)) => {
      const classes = value.trim().split(/\s+/)
      for (const token of classes)
        report(node, token, utilityProblem(token, classes, classText))
    }
    const checkProperties = (properties) => {
      const iteration = properties.find(
        (item) => item.name === 'animation-iteration-count'
      )
      const counts = iteration
        ? postcss.list.comma(String(iteration.value)).map(iterationCount)
        : [1]
      let hasAnimation = false
      for (const { name, node, value } of properties) {
        if (!timingProperty.test(name)) continue
        if (name === 'animation' || name === 'animation-duration')
          hasAnimation = true
        report(node, name, cssProblem(name, value, counts))
      }
      if (iteration && !hasAnimation && counts.some((n) => n !== 1))
        report(
          iteration.node,
          iteration.name,
          counts.some(Number.isNaN) ? 'invalid' : 'long'
        )
    }
    const property = (node, key, value) => {
      const name = typeof key === 'string' && normalizeProperty(key)
      if (
        !name ||
        (!timingProperty.test(name) && name !== 'animation-iteration-count')
      )
        return []
      return [{ node, name, value: staticValue(sourceCode, value) }]
    }
    return {
      Program() {
        const root = sourceCode.parserServices.css
        if (!root) return
        const cssNode = ({ type, source }) => ({
          type,
          loc: {
            start: sourceCode.getLocFromIndex(source.start.offset),
            end: sourceCode.getLocFromIndex(source.end.offset),
          },
        })
        root.walkRules((rule) => {
          const properties = rule.nodes
            .filter((node) => node.type === 'decl')
            .map((node) => ({
              name: node.prop.replace(/^-(?:webkit|moz)-/, ''),
              value: node.value,
              node: cssNode(node),
            }))
          checkProperties(properties)
        })
        root.walkAtRules('apply', (node) =>
          checkClass(cssNode(node), node.params, true)
        )
      },
      ObjectExpression(node) {
        checkProperties(
          node.properties.flatMap((item) =>
            property(item, propertyName(item), item.value)
          )
        )
      },
      AssignmentExpression(node) {
        if (node.left.type === 'MemberExpression')
          checkProperties(property(node, propertyName(node.left), node.right))
      },
      Literal(node) {
        if (typeof node.value === 'string') checkClass(node, node.value)
      },
      TemplateElement(node) {
        checkClass(node, node.value.cooked ?? node.value.raw)
      },
      CallExpression(node) {
        if (node.callee.type !== 'MemberExpression') return
        const name = propertyName(node.callee)
        const [key, value] = node.arguments
        if (name === 'setProperty')
          checkProperties(property(node, staticValue(sourceCode, key), value))
        if (name === 'animate' && key)
          report(
            node,
            'Web Animation timing',
            webAnimationProblem(sourceCode, value)
          )
      },
      JSXAttribute(node) {
        const name = node.name.name
        if (
          !/^(?:(?:enter|exit)Timeout|(?:transition|animation)(?:Duration|Delay))$/.test(
            name
          )
        )
          return
        const value =
          node.value?.type === 'JSXExpressionContainer'
            ? staticValue(sourceCode, node.value.expression)
            : node.value?.value
        const prop = name.endsWith('Timeout')
          ? 'transition-duration'
          : normalizeProperty(name)
        report(node, name, cssProblem(prop, value))
      },
    }
  },
}
