import { expect, test } from '@playwright/test';

import {
  AUDIO_LINE_PRIORITY,
  insertLineNode,
  removeLineNode,
  setAuxInput,
} from './audio-line';

const node = (name: string) => {
  const targets = new Set<string>();
  return {
    name,
    targets,
    connect(target: { name: string }) {
      targets.add(target.name);
    },
    disconnect(target?: { name: string }) {
      if (target) targets.delete(target.name);
      else targets.clear();
    },
  };
};

test('la entrada local sigue a los efectos y salta crossfade y fundidos', () => {
  const destination = node('destination');
  const context = { destination } as unknown as AudioContext;
  const source = node('video') as unknown as MediaElementAudioSourceNode;
  const aux = node('local');
  const insert = (name: string, priority: number) =>
    insertLineNode(
      context,
      source,
      name,
      node(name) as unknown as AudioNode,
      priority,
    );
  const auxNode = aux as unknown as AudioNode;
  insert('crossfade', AUDIO_LINE_PRIORITY.crossfade);
  setAuxInput(context, source, auxNode);
  expect([...aux.targets]).toEqual(['destination']);
  insert('smooth', AUDIO_LINE_PRIORITY.smoothTransitions);
  expect([...aux.targets]).toEqual(['smooth']);
  insert('eq', AUDIO_LINE_PRIORITY.equalizer);
  expect([...aux.targets]).toEqual(['eq']);
  removeLineNode(context, source, 'eq');
  expect([...aux.targets]).toEqual(['smooth']);
  setAuxInput(context, source, null);
  expect([...aux.targets]).toEqual([]);
});
