import { preloadMiniLM } from '../src/lib/localModeling/minilmModel.ts'
import {
  possibleLocalModelingCommands,
  suggestLocalModelingCommand,
} from '../src/lib/localModeling/command.ts'

window.preloadMiniLM = preloadMiniLM
window.suggestLocalModelingCommand = suggestLocalModelingCommand
window.catalogCommand = (input) => possibleLocalModelingCommands(input)[0]
