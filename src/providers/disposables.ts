/** Junta las bajas de lo que se va registrando para deshacerlo de una vez. */
export const createDisposables = () => {
  const pending: (() => void)[] = [];

  return {
    add: (dispose: () => void) => {
      pending.push(dispose);
    },
    dispose: () => {
      for (const dispose of pending.splice(0)) dispose();
    },
  };
};
