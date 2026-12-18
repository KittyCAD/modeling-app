import { Fragment, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { chatExamples } from '@src/lib/home/chatExamples'
import { PreviewPrompt } from '@src/lib/home/GlobalContent'
import { SampleViewer } from '@src/lib/home/SampleViewer'
import styles from './ChatPreview.module.css'

export function ChatPreview() {
  const [chat, selectChat] = useState(chatExamples[0])
  const [showChats, setShowChats] = useState(true)
  const [showViewer, setShowViewer] = useState(true)

  return (
    <div className={styles.preview}>
      <div className={styles.layout}>
        {showChats && (
          <aside className={styles.history} aria-label="Recent Chats">
            <h2 className="m-0 px-1 pb-1 text-xs font-semibold text-2">
              Recent Chats
            </h2>
            <div className={styles.chats}>
              {chatExamples.map((item) => (
                <button
                  key={item.name}
                  type="button"
                  aria-current={item === chat}
                  className={styles.chat}
                  onClick={() => selectChat(item)}
                >
                  <span className="block font-medium">{item.name}</span>
                  <span className="block truncate text-xs text-2">
                    {item.messages.at(-1)?.[0]}
                  </span>
                </button>
              ))}
            </div>
          </aside>
        )}
        <div className={styles.main}>
          <div className={styles.conversation}>
            <div className="flex items-center justify-between px-3 pt-2">
              <button
                type="button"
                aria-label="Toggle recent chats"
                title="Toggle recent chats"
                aria-expanded={showChats}
                onClick={() => setShowChats(!showChats)}
                className={styles.toggle}
              >
                <CustomIcon
                  name="sidebarRight"
                  aria-hidden
                  className="h-5 w-5 rotate-180"
                />
              </button>
              <button
                type="button"
                aria-label="Toggle viewer"
                title="Toggle viewer"
                aria-expanded={showViewer}
                onClick={() => setShowViewer(!showViewer)}
                className={styles.toggle}
              >
                <CustomIcon
                  name="sidebarRight"
                  aria-hidden
                  className="h-5 w-5"
                />
              </button>
            </div>
            <div key={chat.name} className="min-h-0 flex-1 overflow-auto">
              <div className={styles.thread}>
                <h2 className="m-0 text-base font-semibold">{chat.name}</h2>
                {chat.messages.map(([question, answer]) => (
                  <Fragment key={question}>
                    <p className="m-0 ml-auto max-w-[90%] rounded-md bg-ml-green/[0.14] px-2.5 py-1.5">
                      {question}
                    </p>
                    <p className="m-0 max-w-[90%]">{answer}</p>
                  </Fragment>
                ))}
              </div>
            </div>
            <div className={styles.prompt}>
              <PreviewPrompt placeholder="Ask about this model..." />
            </div>
          </div>
          {showViewer && (
            <div className={styles.viewer}>
              <SampleViewer example={chat} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
