import { expect, test } from '@playwright/test';

import { load } from './test-fixtures';

import type { LocalPlaybackState, PrivacyModule } from './types';

const state: LocalPlaybackState = {
  track: {
    id: 'id-secreto-0123456789',
    title: 'Titulo privado',
    artist: 'Artista privado',
    album: 'Album privado',
    duration: 200,
    format: 'mp3',
    available: true,
  },
  isPaused: false,
  elapsedSeconds: 12,
};

test.describe('privacidad de la pista local', () => {
  test('C3/C6: Discord recibe solo «Música local»', async () => {
    const { projectLocalSong } = await load<PrivacyModule>('privacy');

    const song = projectLocalSong('discord', state);

    expect(song).toStrictEqual({
      title: 'Música local',
      artist: '',
      videoId: '',
      isPaused: false,
      elapsedSeconds: 12,
      songDuration: 200,
    });
    expect(JSON.stringify(song)).not.toMatch(/privado|secreto/);
  });

  test('C6: scrobbler, letras y API local no reciben nada', async () => {
    const { projectLocalSong } = await load<PrivacyModule>('privacy');

    for (const consumer of [
      'scrobbler',
      'lyrics',
      'api-server',
      'amuse',
      'tuna-obs',
      'lumiastream',
    ] as const) {
      expect(projectLocalSong(consumer, state), consumer).toBeNull();
    }
  });
});
