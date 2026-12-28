import is from 'electron-is';

import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import { applySegmentSkips, TransitionSegments } from './crossfade-policy';
import { sortSegments } from './segments';

import type { Segment, SkipSegment } from './types';
import type { GetPlayerResponse } from '@/types/get-player-response';
import type { MusicPlayer } from '@/types/music-player';

export type SponsorBlockPluginConfig = {
  enabled: boolean;
  apiURL: string;
  categories: (
    | 'sponsor'
    | 'intro'
    | 'outro'
    | 'interaction'
    | 'selfpromo'
    | 'music_offtopic'
  )[];
};

let currentSegments: Segment[] = [];
const segmentsByVideoId = new Map<string, Segment[]>();
let playerApi: MusicPlayer | null = null;
const transitionSegments = new TransitionSegments();

const applySegments = (target: HTMLVideoElement) => {
  const root = document.documentElement;
  const type2 = root.hasAttribute('data-crossfade-type2');
  const transition = root.hasAttribute('data-crossfade-type2-transition');
  const playingId = playerApi?.getVideoData?.()?.video_id;
  const segments = type2 ? segmentsByVideoId.get(playingId ?? '') ?? [] : currentSegments;
  applySegmentSkips(target, segments, type2, transition, (segment) => {
    if (window.electronIs.dev()) {
      console.log('SponsorBlock: skipping segment', segment);
    }
  }, transitionSegments, playingId ?? null, !type2 || segmentsByVideoId.has(playingId ?? ''));
};

export default createPlugin({
  name: () => t('plugins.sponsorblock.name'),
  description: () => t('plugins.sponsorblock.description'),
  restartNeeded: true,
  config: {
    enabled: true,
    apiURL: 'https://sponsor.ajay.app',
    categories: [
      'sponsor',
      'intro',
      'outro',
      'interaction',
      'selfpromo',
      'music_offtopic',
    ],
  } satisfies SponsorBlockPluginConfig,
  async backend({ getConfig, ipc }) {
    const fetchSegments = async (
      apiURL: string,
      categories: string[],
      videoId: string,
    ) => {
      const sponsorBlockURL = `${apiURL}/api/skipSegments?videoID=${videoId}&categories=${JSON.stringify(
        categories,
      )}`;
      try {
        const resp = await fetch(sponsorBlockURL, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
          redirect: 'follow',
        });
        if (resp.status !== 200) {
          return [];
        }

        const segments = (await resp.json()) as SkipSegment[];
        return sortSegments(segments.map((submission) => submission.segment));
      } catch (error) {
        if (is.dev()) {
          console.log('error on sponsorblock request:', error);
        }

        return [];
      }
    };

    const config = await getConfig();

    const { apiURL, categories } = config;

    ipc.on('peard:video-src-changed', async (data: GetPlayerResponse) => {
      const segments = await fetchSegments(
        apiURL,
        categories,
        data?.videoDetails?.videoId,
      );
      ipc.send('sponsorblock-skip', { videoId: data?.videoDetails?.videoId, segments });
    });
  },
  renderer: {
    timeUpdateListener: (e: Event) => {
      if (e.target instanceof HTMLVideoElement) {
        applySegments(e.target);
      }
    },
    resetSegments: () => {
      if (!document.documentElement.hasAttribute('data-crossfade-type2-transition')) {
        currentSegments = [];
      }
    },
    onCrossfadePlayed: (event: Event) => {
      const { trackId, position } = (event as CustomEvent<{ trackId: string | null; position: number }>).detail;
      if (trackId && Number.isFinite(position)) {
        transitionSegments.observe(trackId, position, true);
      }
    },
    onUserSeek: () => transitionSegments.noteUserSeek(),
    start({ ipc }) {
      ipc.on('sponsorblock-skip', ({ videoId, segments }: { videoId: string; segments: Segment[] }) => {
        if (videoId) {
          segmentsByVideoId.delete(videoId);
          segmentsByVideoId.set(videoId, segments);
          while (segmentsByVideoId.size > 4) {
            const oldest = segmentsByVideoId.keys().next().value;
            if (oldest === undefined) break;
            segmentsByVideoId.delete(oldest);
          }
        }
        currentSegments = segments;
      });
      document.addEventListener('crossfade:type2-played', this.onCrossfadePlayed);
      document.addEventListener('crossfade:type2-user-seek', this.onUserSeek);
    },
    onPlayerApiReady(api) {
      playerApi = api;
      const video = document.querySelector<HTMLVideoElement>('video');
      if (!video) return;

      video.addEventListener('timeupdate', this.timeUpdateListener);
      // Reset segments on song end
      video.addEventListener('emptied', this.resetSegments);
    },
    stop() {
      document.removeEventListener('crossfade:type2-played', this.onCrossfadePlayed);
      document.removeEventListener('crossfade:type2-user-seek', this.onUserSeek);
      transitionSegments.reset();
      playerApi = null;
      segmentsByVideoId.clear();
      currentSegments = [];
      const video = document.querySelector<HTMLVideoElement>('video');
      if (!video) return;

      video.removeEventListener('timeupdate', this.timeUpdateListener);
      video.removeEventListener('emptied', this.resetSegments);
    },
  },
});
