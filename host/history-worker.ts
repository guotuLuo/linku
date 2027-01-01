import { parentPort, workerData } from 'node:worker_threads'
import { readHistory } from './history'

// Keep SQLite, log parsing and decompression off the Electron main thread.
if (parentPort) parentPort.postMessage(readHistory(...(workerData as Parameters<typeof readHistory>)))
