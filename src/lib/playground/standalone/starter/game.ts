import './game.css'

// Replace this welcome screen with the project's game.
const play = (
  window as unknown as {
    playground: { projectName: string; hud: HTMLElement; ready: () => void }
  }
).playground

const welcome = document.createElement('main')
const title = document.createElement('h1')
title.textContent = play.projectName
const hint = document.createElement('p')
const key = document.createElement('kbd')
key.textContent = 'Tab'
hint.append('Press ', key, ' to describe your game to Zookeeper.')
welcome.append(title, hint)
play.hud.append(welcome)
play.ready()
