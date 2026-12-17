import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import styles from './ZookeeperConversationWelcome.module.css'

/**
 * Local authoring surface for the Zookeeper welcome message.
 *
 * When this content needs to come from a remote source, resolve that content
 * before rendering `ZookeeperConversation` and pass it through the
 * `welcomeMessage` prop. That keeps the conversation layout logic unchanged
 * while swapping the content source.
 */
export const ZookeeperConversationWelcome = ({
  variant = 'project',
}: {
  variant?: 'project' | 'global'
}) => {
  const globalComposer = variant === 'global'
  return (
    <div
      data-zookeeper-welcome=""
      data-testid="ml-ephant-conversation-welcome"
      className={
        globalComposer ? styles.globalWelcome : 'mx-auto max-w-sm px-4 py-6'
      }
    >
      <div
        className={
          globalComposer ? 'flex items-center gap-4' : 'mb-5 text-center'
        }
      >
        <div
          className={`bg-img-mel h-14 w-14 shrink-0 rounded-xl ${globalComposer ? '' : 'mx-auto mb-3'}`}
          role="img"
          aria-label="Zookeeper"
        />
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            Hello there, I’m Zookeeper.
          </h2>
          <p className="mt-1 text-sm text-2">
            {globalComposer
              ? 'I can help you build, edit, analyze, and manufacture parametric CAD models.'
              : 'I can help you build and edit parametric CAD models in this project.'}
          </p>
        </div>
      </div>
      <ul className="grid gap-4">
        <WelcomeItem icon="model" heading="Design a part">
          Describe a part and I’ll build it with editable features.
        </WelcomeItem>
        <WelcomeItem icon="chat" heading="Review a design">
          Ask how to improve a part for manufacturing.
        </WelcomeItem>
        <WelcomeItem icon="ruler" heading="Analyze geometry">
          {globalComposer
            ? 'Run engineering simulations or calculate physical properties.'
            : 'Check volume, surface area or center of mass.'}
        </WelcomeItem>
        <WelcomeItem icon="paperclip" heading="Work from an image">
          Attach a reference image to guide the design.
        </WelcomeItem>
      </ul>
    </div>
  )
}

function WelcomeItem({
  icon,
  heading,
  children,
}: {
  icon: CustomIconName
  heading: string
  children: string
}) {
  return (
    <li className="flex items-start gap-3">
      <CustomIcon
        name={icon}
        className="w-5 shrink-0 text-2"
        aria-hidden="true"
      />
      <div>
        <h3 className="text-sm font-medium">{heading}</h3>
        <p className="mt-0.5 text-xs leading-relaxed text-2">{children}</p>
      </div>
    </li>
  )
}
