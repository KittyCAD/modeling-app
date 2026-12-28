import { OpenInDesktopApp } from '@src/components/OpenInDesktopApp'
import { useDesktopHandoff } from '@src/lib/navigation/routeInputs'

export const OpenInDesktopAppHandler = (props: React.PropsWithChildren) => {
  const handoff = useDesktopHandoff()
  return handoff ? <OpenInDesktopApp {...handoff} /> : props.children
}
