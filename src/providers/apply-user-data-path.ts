import fs from 'node:fs';

import { app } from 'electron';

import { resolveUserDataPath } from '@/config/user-data-path';

const userDataPath = resolveUserDataPath(app.getPath('appData'), process.argv);

if (userDataPath) {
  fs.mkdirSync(userDataPath, { recursive: true });
  app.setPath('userData', userDataPath);
}
