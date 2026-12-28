import { expect, test } from '@playwright/test';

import { createSingleWindow } from './single-window';

const fakeWindow = () => {
  let destroyed = false;
  return {
    isDestroyed: () => destroyed,
    destroy: () => {
      destroyed = true;
    },
  };
};
type Fake = ReturnType<typeof fakeWindow>;

const setup = () => {
  const creations: ((window: Fake | null) => void)[] = [];
  const holder = createSingleWindow<Fake>(
    () => new Promise((resolve) => creations.push(resolve)),
  );
  return { holder, creations };
};
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('si la primera creación falla, quienes esperaban comparten la nueva', async () => {
  const { holder, creations } = setup();
  const first = holder.get();
  const second = holder.get();
  const third = holder.get();
  creations[0](null);
  await tick();
  expect(creations.length).toBe(2);
  const window = fakeWindow();
  creations[1](window);
  expect(await first).toBeNull();
  expect(await second).toBe(window);
  expect(await third).toBe(window);
});

test('dispose durante una creación destruye la ventana', async () => {
  const { holder, creations } = setup();
  holder.get().catch(() => {});
  const disposing = holder.dispose();
  const window = fakeWindow();
  creations[0](window);
  await disposing;
  expect(window.isDestroyed()).toBe(true);
});

test('tras dispose no se crea otra, tampoco para quien esperaba', async () => {
  const { holder, creations } = setup();
  holder.get().catch(() => {});
  const waiting = holder.get();
  const disposing = holder.dispose();
  creations[0](null);
  await disposing;
  expect(await waiting).toBeNull();
  expect(await holder.get()).toBeNull();
  expect(creations.length).toBe(1);
});

test('una ventana viva se reutiliza y una destruida se recrea', async () => {
  const { holder, creations } = setup();
  const window = fakeWindow();
  const first = holder.get();
  creations[0](window);
  expect(await first).toBe(window);
  expect(await holder.get()).toBe(window);
  window.destroy();
  holder.get().catch(() => {});
  await tick();
  expect(creations.length).toBe(2);
});
