import { baseUnitsUnion, type BaseUnit } from '@src/lib/settings/settingsTypes'

const unitNames: Record<BaseUnit, RegExp> = {
  mm: /^(?:mm|millimet(?:er|re)s?)$/i,
  cm: /^(?:cm|centimet(?:er|re)s?)$/i,
  m: /^(?:m|met(?:er|re)s?)$/i,
  in: /^(?:in|inch(?:es)?|["″])$/i,
  ft: /^(?:ft|foot|feet|['′])$/i,
  yd: /^(?:yd|yards?)$/i,
}

/** An explicit unit preference wins over dimensions. Ambiguous prompts
 * leave the choice to the user's modeling settings. */
export function promptUnits(text: string): BaseUnit | undefined {
  const preferences = new Set<BaseUnit>()
  const dimensions = new Set<BaseUnit>()
  for (const match of text.matchAll(
    /(\b(?:use|in|units?(?:\s+(?:of|to|are))?)(?:\s*[:=]\s*|\s+)|\d\s*[-–]?\s*)([a-z]+|["″′'])/gi
  )) {
    const [, prefix, token] = match
    const unit = baseUnitsUnion.find((key) => unitNames[key].test(token))
    if (!unit) continue
    if (/^\d/.test(prefix)) {
      // "two holes, 3 in a row" is not an imperial measurement.
      if (
        /^in$/i.test(token) &&
        /^\d\s+$/.test(prefix) &&
        /^\s+(?:a|an|the|each|every|one|two)\b/i.test(
          text.slice(match.index + match[0].length)
        )
      )
        continue
      dimensions.add(unit)
    } else preferences.add(unit)
  }
  const choices = preferences.size ? preferences : dimensions
  return choices.size === 1 ? choices.values().next().value : undefined
}

export function newChatProject(text: string) {
  return {
    name: 'Untitled ' + crypto.randomUUID().slice(0, 8),
    units: promptUnits(text),
  }
}
