# Keep project recovery with the feature that requested the change

Several conversations can edit the same project. A conversation ID alone cannot tell whether a migration is still the latest operation. The API may also replay a migration as an ordinary prompt.

Zookeeper reports a sent request to project behaviors. KCL migration remembers the original's identifiers in Personal Resources and retires them on the next prompt for that project. The server keeps the original files. Restoring requires an explicit decision and another check of the account, conversation and project after download.

Project Session owns file writes and undo. A live reply retains its opening through queued work and the final write. Replay reconstructs what happened without acquiring permission to repeat it.
