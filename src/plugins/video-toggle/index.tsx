import { createSignal, Show } from 'solid-js';
import { render } from 'solid-js/web';

import { t } from '@/i18n';
import { type MenuTemplate } from '@/menu';
import { moveVolumeHud as preciseVolumeMoveVolumeHud } from '@/plugins/precise-volume/renderer';
import { type ThumbnailElement } from '@/types/get-player-response';
import { createPlugin } from '@/utils';

import { artworkCandidates, loadArtwork } from './artwork';
import buttonSwitcherStyle from './button-switcher.css?inline';
import forceHideStyle from './force-hide.css?inline';
import {
  effectiveMode,
  isNoVideo,
  needsQualityChange,
  NO_VIDEO_ATTR,
  NO_VIDEO_BODY_CLASS,
  pickLowestQuality,
  planNoVideo,
  snapshotAvToggle,
} from './no-video';
import noVideoStyle from './no-video.css?inline';
import { VideoSwitchButton } from './templates/video-switch-button';

export type VideoTogglePluginConfig = {
  enabled: boolean;
  hideVideo: boolean;
  mode: 'custom' | 'native' | 'disabled';
  forceHide: boolean;
  align: 'left' | 'middle' | 'right';
  /** Never show the video clip: song mode / cover art only (default). */
  noVideo: boolean;
};

export default createPlugin({
  name: () => t('plugins.video-toggle.name'),
  description: () => t('plugins.video-toggle.description'),
  restartNeeded: true,
  config: {
    enabled: true,
    hideVideo: true,
    mode: 'custom',
    forceHide: false,
    align: 'left',
    noVideo: true,
  } as VideoTogglePluginConfig,
  stylesheets: [buttonSwitcherStyle, forceHideStyle, noVideoStyle],
  menu: async ({ getConfig, setConfig }): Promise<MenuTemplate> => {
    const config = await getConfig();

    return [
      {
        label: t('plugins.video-toggle.menu.no-video'),
        type: 'checkbox',
        checked: config.noVideo,
        click(item) {
          setConfig({ noVideo: item.checked });
        },
      },
      {
        label: t('plugins.video-toggle.menu.mode.label'),
        submenu: [
          {
            label: t('plugins.video-toggle.menu.mode.submenu.custom'),
            type: 'radio',
            checked: config.mode === 'custom',
            click() {
              setConfig({ mode: 'custom' });
            },
          },
          {
            label: t('plugins.video-toggle.menu.mode.submenu.native'),
            type: 'radio',
            checked: config.mode === 'native',
            click() {
              setConfig({ mode: 'native' });
            },
          },
          {
            label: t('plugins.video-toggle.menu.mode.submenu.disabled'),
            type: 'radio',
            checked: config.mode === 'disabled',
            click() {
              setConfig({ mode: 'disabled' });
            },
          },
        ],
      },
      {
        label: t('plugins.video-toggle.menu.align.label'),
        submenu: [
          {
            label: t('plugins.video-toggle.menu.align.submenu.left'),
            type: 'radio',
            checked: config.align === 'left',
            click() {
              setConfig({ align: 'left' });
            },
          },
          {
            label: t('plugins.video-toggle.menu.align.submenu.middle'),
            type: 'radio',
            checked: config.align === 'middle',
            click() {
              setConfig({ align: 'middle' });
            },
          },
          {
            label: t('plugins.video-toggle.menu.align.submenu.right'),
            type: 'radio',
            checked: config.align === 'right',
            click() {
              setConfig({ align: 'right' });
            },
          },
        ],
      },
      {
        label: t('plugins.video-toggle.menu.force-hide'),
        type: 'checkbox',
        checked: config.forceHide,
        click(item) {
          setConfig({ forceHide: item.checked });
        },
      },
    ];
  },

  renderer: {
    config: null as VideoTogglePluginConfig | null,
    applyStyleClass: (config: VideoTogglePluginConfig) => {
      document.body.classList.toggle(NO_VIDEO_BODY_CLASS, isNoVideo(config));
      document.documentElement.toggleAttribute(
        NO_VIDEO_ATTR,
        isNoVideo(config),
      );
      if (config.forceHide) {
        document.body.classList.add('video-toggle-force-hide');
        document.body.classList.remove('video-toggle-custom-mode');
      } else if (effectiveMode(config) === 'custom') {
        document.body.classList.add('video-toggle-custom-mode');
        document.body.classList.remove('video-toggle-force-hide');
      }
    },
    async start({ getConfig }) {
      const config = await getConfig();
      this.applyStyleClass(config);

      if (config.forceHide) {
        return;
      }

      switch (effectiveMode(config)) {
        case 'native': {
          document
            .querySelector('ytmusic-player-page')
            ?.setAttribute('has-av-switcher', '');
          document
            .querySelector('ytmusic-player')
            ?.setAttribute('has-av-switcher', '');
          document
            .querySelector('ytmusic-av-toggle')
            ?.removeAttribute('toggle-disabled');
          return;
        }

        case 'disabled': {
          document
            .querySelector('ytmusic-player-page')
            ?.removeAttribute('has-av-switcher');
          document
            .querySelector('ytmusic-player')
            ?.removeAttribute('has-av-switcher');
          document
            .querySelector('ytmusic-av-toggle')
            ?.setAttribute('toggle-disabled', '');
          return;
        }
      }
    },
    async onPlayerApiReady(api, { getConfig }) {
      const [showButton, setShowButton] = createSignal(true);

      const config = await getConfig();
      this.config = config;

      const moveVolumeHud = (await window.mainConfig.plugins.isEnabled(
        'precise-volume',
      ))
        ? (preciseVolumeMoveVolumeHud as (_: boolean) => void)
        : () => {};

      const player = document.querySelector<
        HTMLElement & { videoMode: boolean }
      >('ytmusic-player');
      const video = document.querySelector<HTMLVideoElement>('video');

      const switchButtonContainer = document.createElement('div');
      switchButtonContainer.id = 'ytmd-video-toggle-switch-button-container';
      switchButtonContainer.style.display = 'flex';
      render(
        () => (
          <Show when={showButton()}>
            <VideoSwitchButton
              onChange={(e) => {
                const target = e.target as HTMLInputElement;

                setVideoState(target.checked);
              }}
              onClick={(e) => e.stopPropagation()}
              songButtonText={t('plugins.video-toggle.templates.button-song')}
              videoButtonText={t('plugins.video-toggle.templates.button-video')}
            />
          </Show>
        ),
        switchButtonContainer,
      );

      const forceThumbnail = (img: HTMLImageElement) => {
        const thumbnails: ThumbnailElement[] =
          api?.getPlayerResponse()?.videoDetails?.thumbnail?.thumbnails ?? [];
        if (thumbnails && thumbnails.length > 0) {
          const thumbnail = thumbnails.at(-1)?.url.split('?')[0];
          if (thumbnail) img.src = thumbnail;
        }
      };

      const setVideoState = (showVideo: boolean, persist = true) => {
        if (persist && this.config) {
          this.config.hideVideo = !showVideo;
          window.mainConfig.plugins.setOptions('video-toggle', this.config);
        }

        const checkbox = document.querySelector<HTMLInputElement>(
          '.video-switch-button-checkbox',
        ); // custom mode
        if (checkbox) checkbox.checked = showVideo;

        if (player) {
          player.style.margin = showVideo ? '' : 'auto 0px';
          player.setAttribute(
            'playback-mode',
            showVideo ? 'OMV_PREFERRED' : 'ATV_PREFERRED',
          );

          document.querySelector<HTMLElement>(
            '#song-video.ytmusic-player',
          )!.style.display = showVideo ? 'block' : 'none';
          document.querySelector<HTMLElement>('#song-image')!.style.display =
            showVideo ? 'none' : 'block';

          if (showVideo && video && !video.style.top) {
            video.style.top = `${
              (player.clientHeight - video.clientHeight) / 2
            }px`;
          }

          moveVolumeHud(showVideo);
        }
      };

      // --- No video clip mode (phases A and B) ---------------------------
      const SETTLE_DELAYS_MS = [0, 800, 2500];
      let noVideoTimers: number[] = [];
      let noVideoTrackId: string | undefined;
      let songClickedFor: string | undefined;
      let lowQualityApplied = false;

      const clearNoVideoTimers = () => {
        for (const timer of noVideoTimers) window.clearTimeout(timer);
        noVideoTimers = [];
      };

      const restoreAutoQuality = () => {
        if (!lowQualityApplied) return;
        lowQualityApplied = false;
        try {
          api.setPlaybackQualityRange('auto');
        } catch {
          // The player may be gone; nothing to restore.
        }
      };

      const runNoVideoStep = (videoId: string, settled: boolean) => {
        if (noVideoTrackId !== videoId || !isNoVideo(this.config)) return;

        const details = api.getPlayerResponse()?.videoDetails;
        const plan = planNoVideo(
          this.config!,
          {
            musicVideoType: details?.musicVideoType,
            isLive: Boolean(details?.isLiveContent),
            isAd: document.querySelector('.ad-showing') !== null,
          },
          snapshotAvToggle(document.querySelector('ytmusic-av-toggle')),
          songClickedFor === videoId,
          settled,
        );

        if (plan.clickSong) {
          const button = document.querySelector<HTMLElement>(
            'ytmusic-av-toggle .song-button',
          );
          if (button) {
            songClickedFor = videoId; // at most one click per track: no loops
            button.click();
          }
        }

        if (plan.lowQuality) {
          const target = pickLowestQuality(api.getAvailableQualityLevels());
          if (needsQualityChange(api.getPlaybackQuality(), target)) {
            api.setPlaybackQualityRange(target!);
            lowQualityApplied = true;
          }
        }
      };

      let artworkGeneration = 0;
      const updateNoVideoArtwork = (videoId: string) => {
        const generation = ++artworkGeneration;
        const thumbnails = api.getPlayerResponse()?.videoDetails?.thumbnail?.thumbnails ?? [];
        void loadArtwork(artworkCandidates(thumbnails)).then((url) => {
          if (!url || generation !== artworkGeneration || !isNoVideo(this.config) ||
              api.getPlayerResponse()?.videoDetails?.videoId !== videoId) return;
          const image = document.querySelector<HTMLImageElement>('#song-image #img');
          if (image) image.src = url;
        });
      };

      const enforceNoVideo = () => {
        clearNoVideoTimers();
        setVideoState(false, false);
        setShowButton(false);
        moveVolumeHud(false);

        const videoId = api.getPlayerResponse()?.videoDetails?.videoId;
        if (!videoId) return;
        noVideoTrackId = videoId;
        updateNoVideoArtwork(videoId);
        SETTLE_DELAYS_MS.forEach((delay, index) => {
          noVideoTimers.push(
            window.setTimeout(
              () => runNoVideoStep(videoId, index === SETTLE_DELAYS_MS.length - 1),
              delay,
            ),
          );
        });
      };

      const videoStarted = () => {
        if (isNoVideo(this.config)) {
          enforceNoVideo();
          return;
        }

        const videoDetails = api.getPlayerResponse()?.videoDetails;
        if (!videoDetails) return;

        if (videoDetails.musicVideoType === 'MUSIC_VIDEO_TYPE_ATV') {
          // Video doesn't exist -> switch to song mode
          setVideoState(false);
          // Hide toggle button
          setShowButton(false);
        } else {
          const songImage = document.querySelector<HTMLImageElement>(
            '#song-image #img.style-scope.yt-img-shadow',
          );
          if (!songImage) {
            return;
          }
          // Switch to high-res thumbnail
          forceThumbnail(songImage);
          // Show toggle button
          setShowButton(true);
          // Change display to video mode if video exist & video is hidden & option.hideVideo = false
          if (
            !this.config?.hideVideo &&
            document.querySelector<HTMLElement>('#song-video.ytmusic-player')
              ?.style.display === 'none'
          ) {
            setVideoState(true);
          } else {
            moveVolumeHud(!this.config?.hideVideo);
          }
        }
      };

      /**
       * On load, after a delay, the page overrides the playback-mode to 'OMV_PREFERRED' which causes weird aspect ratio in the image container
       * this function fix the problem by overriding that override :)
       */
      const forcePlaybackMode = () => {
        if (player) {
          const playbackModeObserver = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
              if (mutation.target instanceof HTMLElement) {
                const target = mutation.target;
                if (target.getAttribute('playback-mode') !== 'ATV_PREFERRED') {
                  playbackModeObserver.disconnect();
                  target.setAttribute('playback-mode', 'ATV_PREFERRED');
                }
              }
            }
          });
          playbackModeObserver.observe(player, {
            attributeFilter: ['playback-mode'],
          });
        }
      };

      const observeThumbnail = () => {
        const playbackModeObserver = new MutationObserver((mutations) => {
          if (!player?.videoMode) {
            return;
          }

          for (const mutation of mutations) {
            if (mutation.target instanceof HTMLImageElement) {
              const target = mutation.target;
              if (!target.src.startsWith('data:')) {
                continue;
              }

              forceThumbnail(target);
            }
          }
        });
        playbackModeObserver.observe(
          document.querySelector('#song-image #img.style-scope.yt-img-shadow')!,
          { attributeFilter: ['src'] },
        );
      };

      this.onNoVideoDisabled = () => {
        artworkGeneration++;
        clearNoVideoTimers();
        restoreAutoQuality();
      };

      if (effectiveMode(config) === 'custom') {
        setTimeout(() => {
          const playerSelector =
            document.querySelector<HTMLVideoElement>('#player');
          if (!playerSelector) return;

          playerSelector.prepend(switchButtonContainer);
          setVideoState(!isNoVideo(config) && !config.hideVideo, false);
          forcePlaybackMode();
          if (video) {
            video.style.height = 'auto';
          }
          video?.addEventListener('peard:src-changed', videoStarted);
          observeThumbnail();
          videoStarted();
          switch (config.align) {
            case 'right': {
              switchButtonContainer.style.justifyContent = 'flex-end';
              return;
            }

            case 'middle': {
              switchButtonContainer.style.justifyContent = 'center';
              return;
            }

            default:
            case 'left': {
              switchButtonContainer.style.justifyContent = 'flex-start';
            }
          }
        }, 0);
      }
    },
    onNoVideoDisabled: null as (() => void) | null,
    onConfigChange(newConfig) {
      const wasNoVideo = isNoVideo(this.config);
      this.config = newConfig;
      this.applyStyleClass(newConfig);
      if (wasNoVideo && !isNoVideo(newConfig)) this.onNoVideoDisabled?.();
    },
  },
});
