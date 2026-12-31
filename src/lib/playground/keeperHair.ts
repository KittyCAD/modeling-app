import { paints } from '@src/lib/playground/agentProtocol'
import {
  type KeeperAppearancePatch,
  type KeeperProfile,
  parseAppearancePatch,
} from '@src/lib/playground/keeperAppearance'

export const hairGuidance =
  'When sharedKeeper is present, Zookeeper carries her hair between hubs. Missing fields mean natural blonde braids. For an explicit request to change your hair, send only a host command such as "zk.hair bob #a64729". Use braids, bob or ponytail, then an optional #rrggbb color. Omit style or color to keep it. Use "zk.hair reset" for the original look. Do not edit game files for hair. For questions or unsupported styles, explain the choices without a command. Outfits, hats and equipment belong to each game.'

const colors = new Map(
  Object.entries({
    ...paints,
    black: '#25202c',
    brown: '#74452e',
    auburn: '#9b442a',
    blonde: '#e8bd7d',
    silver: '#bbc3ce',
    white: '#f0ecdf',
  })
)

function hairOptions(options: string) {
  if (options === 'reset') return { hairStyle: null, hairColor: null }
  const words = options.split(/\s+/)
  const patch: KeeperAppearancePatch = {}
  for (const word of words) {
    if (word === 'braids' || word === 'bob' || word === 'ponytail') {
      if (patch.hairStyle) return
      patch.hairStyle = word
    } else {
      if (patch.hairColor) return
      patch.hairColor = colors.get(word) ?? word
    }
  }
  return parseAppearancePatch(patch)
}

// Only complete, unambiguous requests bypass the agent. Leave questions,
// references to other characters and compound requests in the usual chat.
export function directHairRequest(prompt: string) {
  const text = prompt
    .trim()
    .toLowerCase()
    .replace(/^(?:zk|zookeeper)[, ]+/, '')
    .replace(/^please /, '')
    .replace(/[.!]+$/, '')
  if (text === 'reset your hair') return hairOptions('reset')
  const cut = /^give yourself a ((?:\w+ )?(?:bob|ponytail))$/.exec(text)
  if (cut) return hairOptions(cut[1])
  const options =
    /^(?:(?:dye|make|change|put|wear|style|cut) your hair (?:to |in |into )?|zk\.hair )(?:a )?(.+)$/.exec(
      text
    )?.[1]
  if (options) return hairOptions(options)
}

export function requestedHairChange(prompt: string, command: string) {
  if (!/\b(hair|hairstyle|haircut|braids?|ponytail|bob)\b/i.test(prompt)) return
  if (
    /\b(if i|do not|don't|don’t|never|would it|does it|what if)\b/i.test(prompt)
  )
    return
  const options = /^zk\.hair (.+)$/.exec(command)?.[1]
  if (options) return hairOptions(options)
}

export async function changeKeeperHair(
  profile: KeeperProfile,
  patch: KeeperAppearancePatch
) {
  try {
    await profile.update(patch)
  } catch {
    return 'I couldn’t save my hair change. Check your Zoo account and try again.'
  }
  const changed =
    patch.hairStyle === null && patch.hairColor === null
      ? 'I’m back to my original braids.'
      : 'I changed my hair.'
  return (
    changed +
    (profile.temporary
      ? ' This look lasts for this Play session.'
      : ' I’ll keep this look across hubs on this device.')
  )
}
