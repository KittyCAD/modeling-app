import { suggestLocalModelingCommand } from '../src/lib/localModeling/command.ts'
import { Wllama } from '@wllama/wllama'

const createChatCompletion = Wllama.prototype.createChatCompletion
Wllama.prototype.createChatCompletion = async function (...args) {
  const response = await createChatCompletion.apply(this, args)
  window.localModelingUsages ??= []
  window.localModelingResponses ??= []
  window.localModelingResponses.push(response.choices[0]?.message.content ?? '')
  if (response.usage) window.localModelingUsages.push(response.usage)
  return response
}

window.suggestLocalModelingCommand = (input) =>
  suggestLocalModelingCommand(input, undefined, (percent) => {
    document.querySelector('#model-status').textContent =
      percent === undefined ? '' : `Downloading model: ${percent}%`
  })
