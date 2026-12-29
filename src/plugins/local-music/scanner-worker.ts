import { parentPort, workerData } from 'node:worker_threads';

import { getMetadataBytesRead } from './authorized-file';
import { scanFolders } from './library';

import type { LibraryIndex } from './types';

interface ScanInput {
  roots: string[];
  previous: LibraryIndex;
}

const input = workerData as ScanInput;
scanFolders(input.roots, {
  previous: input.previous,
  onBatch: (tracks) =>
    parentPort?.postMessage({ type: 'batch', count: tracks.length }),
}).then(
  (index) =>
    parentPort?.postMessage({
      type: 'done',
      index,
      bytesRead: getMetadataBytesRead(),
    }),
  () => parentPort?.postMessage({ type: 'error' }),
);
