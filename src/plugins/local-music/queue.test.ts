import { expect, test } from '@playwright/test';

import { load } from './test-fixtures';

import type { LocalQueue, QueueModule } from './types';

const queues = () => load<QueueModule>('queue');
const all = () => true;
const ids = ['a', 'b', 'c', 'd'];

test.describe('cola local', () => {
  test('siguiente y anterior en orden', async () => {
    const { createQueue, next, previous } = await queues();
    const start = createQueue(ids, { startId: 'b' });

    expect(start.currentId).toBe('b');
    expect(next(start, all).currentId).toBe('c');
    expect(previous(start, all).currentId).toBe('a');
    expect(start.currentId).toBe('b'); // Pura: no muta la entrada.
  });

  test('sin startId empieza por la primera; vacía no tiene actual', async () => {
    const { createQueue, next, previous } = await queues();

    expect(createQueue(ids).currentId).toBe('a');
    const empty = createQueue([]);
    expect(empty.currentId).toBeNull();
    expect(next(empty, all).currentId).toBeNull();
    expect(previous(empty, all).currentId).toBeNull();
  });

  test('fin de cola sin repetir; anterior se queda en la primera', async () => {
    const { createQueue, next, previous } = await queues();

    expect(next(createQueue(ids, { startId: 'd' }), all).currentId).toBeNull();
    expect(previous(createQueue(ids), all).currentId).toBe('a');
  });

  test('repetir todo da la vuelta', async () => {
    const { createQueue, next, previous, setRepeat } = await queues();
    const last = setRepeat(createQueue(ids, { startId: 'd' }), 'all');

    expect(next(last, all, { auto: true }).currentId).toBe('a');
    expect(previous(next(last, all), all).currentId).toBe('d');
  });

  test('repetir una: solo al acabar sola', async () => {
    const { createQueue, next } = await queues();
    const queue = createQueue(ids, { startId: 'b', repeat: 'one' });

    expect(next(queue, all, { auto: true }).currentId).toBe('b');
    expect(next(queue, all).currentId).toBe('c');
  });

  test('C4/C5: salta las no disponibles', async () => {
    const { createQueue, next, previous } = await queues();
    const available = (id: string) => id !== 'b' && id !== 'c';

    expect(next(createQueue(ids), available).currentId).toBe('d');
    expect(
      previous(createQueue(ids, { startId: 'd' }), available).currentId,
    ).toBe('a');
    expect(
      next(createQueue(ids, { repeat: 'one' }), (id) => id !== 'a', {
        auto: true,
      }).currentId,
    ).toBe('b');
  });

  test('ninguna disponible termina sin bucle infinito', async () => {
    const { createQueue, next, previous } = await queues();
    const none = () => false;

    for (const repeat of ['off', 'all', 'one'] as const) {
      const queue = createQueue(ids, { repeat });
      expect(next(queue, none, { auto: true }).currentId).toBeNull();
      expect(previous(queue, none).currentId).toBeNull();
    }
  });

  test('aleatorio: conserva la actual y recorre todas una vez', async () => {
    const { createQueue, next, setShuffle } = await queues();
    const many = Array.from({ length: 20 }, (_, i) => `p${i}`);
    let seed = 1;
    const random = () =>
      (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    let queue: LocalQueue = setShuffle(
      createQueue(many, { startId: 'p5' }),
      true,
      random,
    );
    expect(queue.shuffle).toBe(true);
    const played: string[] = [];
    while (queue.currentId !== null && played.length <= many.length) {
      played.push(queue.currentId);
      queue = next(queue, all);
    }

    expect(played[0]).toBe('p5');
    expect([...played].sort()).toEqual([...many].sort());
    expect(played).not.toEqual(['p5', ...many.filter((id) => id !== 'p5')]);
  });

  test('quitar el aleatorio vuelve al orden normal', async () => {
    const { createQueue, next, setShuffle } = await queues();
    const shuffled = createQueue(ids, { startId: 'b', shuffle: true });

    const normal = setShuffle(shuffled, false);

    expect(normal.currentId).toBe('b');
    expect(next(normal, all).currentId).toBe('c');
  });
});
