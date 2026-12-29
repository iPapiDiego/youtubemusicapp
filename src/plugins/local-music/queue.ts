import type { LocalQueue, RepeatMode } from './types';

interface Queue extends LocalQueue {
  readonly order: readonly string[];
}

const shuffled = (ids: readonly string[], random: () => number): string[] => {
  const result = [...ids];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.max(0, Math.min(i, Math.floor(random() * (i + 1))));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

export const createQueue = (
  ids: string[],
  options: {
    startId?: string;
    shuffle?: boolean;
    repeat?: RepeatMode;
    random?: () => number;
  } = {},
): LocalQueue => {
  const currentId =
    options.startId && ids.includes(options.startId)
      ? options.startId
      : (ids[0] ?? null);
  const queue: Queue = {
    ids: [...ids],
    currentId,
    shuffle: false,
    repeat: options.repeat ?? 'off',
    order: [...ids],
  };
  return options.shuffle ? setShuffle(queue, true, options.random) : queue;
};

export const setShuffle = (
  queue: LocalQueue,
  shuffle: boolean,
  random = Math.random,
): LocalQueue => {
  if (queue.shuffle === shuffle) return queue;
  const order =
    shuffle && queue.currentId !== null
      ? [
          queue.currentId,
          ...shuffled(
            queue.ids.filter((id) => id !== queue.currentId),
            random,
          ),
        ]
      : [...queue.ids];
  return { ...queue, shuffle, order } as Queue;
};

export const playOrder = (queue: LocalQueue): readonly string[] =>
  (queue as Queue).order;

export const setRepeat = (
  queue: LocalQueue,
  repeat: RepeatMode,
): LocalQueue => ({ ...queue, repeat });

const move = (
  queue: LocalQueue,
  available: (id: string) => boolean,
  direction: 1 | -1,
  auto = false,
): LocalQueue => {
  const order = (queue as Queue).order;
  if (queue.currentId === null || order.length === 0)
    return { ...queue, currentId: null };
  if (
    direction === 1 &&
    auto &&
    queue.repeat === 'one' &&
    available(queue.currentId)
  )
    return queue;
  const index = order.indexOf(queue.currentId);
  for (let step = 1; step <= order.length; step++) {
    let target = index + (step * direction);
    if (queue.repeat === 'all') target = (target + order.length) % order.length;
    else if (target < 0 || target >= order.length) break;
    if (available(order[target])) return { ...queue, currentId: order[target] };
  }
  if (direction === -1 && queue.repeat !== 'all' && available(queue.currentId))
    return queue;
  return { ...queue, currentId: null };
};
export const next = (
  queue: LocalQueue,
  available: (id: string) => boolean,
  options?: { auto?: boolean },
): LocalQueue => move(queue, available, 1, options?.auto);
export const previous = (
  queue: LocalQueue,
  available: (id: string) => boolean,
): LocalQueue => move(queue, available, -1);
