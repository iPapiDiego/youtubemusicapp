import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import { backend } from './backend';
import { preload } from './preload';

export default createPlugin({
  name: () => t('plugins.local-music.name'),
  description: () => t('plugins.local-music.description'),
  restartNeeded: false,
  config: { enabled: true },
  backend,
  preload,
});
