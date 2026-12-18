import { createRenderer } from '@/utils';

import type { CustomOutputPluginConfig } from './index';
import type { RendererContext } from '@/types/contexts';
import type { MusicPlayer } from '@/types/music-player';

const updateDeviceList = async (
  context: RendererContext<CustomOutputPluginConfig>,
) => {
  const options = await context.getConfig();
  const newDevices: Record<string, string> = {};
  const devices = await navigator.mediaDevices
    .enumerateDevices()
    .then((devices) =>
      devices.filter((device) => device.kind === 'audiooutput'),
    );
  for (const device of devices) {
    if (!device.deviceId) continue;
    const label = device.label || options.devices?.[device.deviceId];
    if (label || device.deviceId === 'default') {
      newDevices[device.deviceId] = label || 'Default';
    }
  }
  options.devices = newDevices;
  context.setConfig(options);
};

const updateSinkId = async (
  audioContext?: AudioContext & {
    setSinkId?: (sinkId: string) => Promise<void>;
  },
  sinkId?: string,
) => {
  if (!audioContext || !sinkId) return;
  if (!('setSinkId' in audioContext)) return;

  if (typeof audioContext.setSinkId === 'function') {
    try {
      await audioContext.setSinkId(sinkId);
    } catch {
      console.warn('[Custom Output Device] Saved audio output is unavailable');
    }
  }
};

export const renderer = createRenderer<
  {
    options?: CustomOutputPluginConfig;
    audioContext?: AudioContext;
    audioCanPlayHandler: (event: CustomEvent<Compressor>) => Promise<void>;
  },
  CustomOutputPluginConfig
>({
  async audioCanPlayHandler({ detail: { audioContext } }) {
    this.audioContext = audioContext;
    await updateSinkId(audioContext, this.options!.output);
  },

  async onPlayerApiReady(_: MusicPlayer, context) {
    this.options = await context.getConfig();
    navigator.mediaDevices.ondevicechange = async () =>
      await updateDeviceList(context);

    document.addEventListener(
      'peard:audio-can-play',
      this.audioCanPlayHandler,
      {
        once: true,
        passive: true,
      },
    );
    await updateDeviceList(context);
  },

  stop() {
    document.removeEventListener(
      'peard:audio-can-play',
      this.audioCanPlayHandler,
    );
    navigator.mediaDevices.ondevicechange = null;
  },

  async onConfigChange(config) {
    this.options = config;
    await updateSinkId(this.audioContext, config.output);
  },
});
