import {
  createRustWorkerHandler,
  type RustWorkerRequest,
} from '@src/lib/communityPlugins/rustGuest'

const handle = createRustWorkerHandler()
self.onmessage = ({ data }: MessageEvent<RustWorkerRequest>) => {
  void handle(data).then((response) => self.postMessage(response))
}
