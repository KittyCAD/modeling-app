self.addEventListener('message', () => {
  void import('./worker-detail').then(async (detail) => {
    self.postMessage(await detail.describeWorker())
  })
})
