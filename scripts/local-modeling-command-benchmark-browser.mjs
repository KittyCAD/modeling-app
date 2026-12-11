import { suggestLocalModelingCommand } from '../src/lib/localModelingCommand.ts'

window.suggestLocalModelingCommand = (input) =>
  suggestLocalModelingCommand(input, undefined, (percent) => {
    document.querySelector('#model-status').textContent =
      percent === undefined ? '' : `Downloading model: ${percent}%`
  })
