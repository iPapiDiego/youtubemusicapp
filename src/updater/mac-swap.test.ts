import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { expect, test } from '@playwright/test';

import { MAC_SWAP_SCRIPT } from './mac-swap';

test.describe('MAC_SWAP_SCRIPT', () => {
  test.skip(
    process.platform !== 'darwin' && process.platform !== 'linux',
    'necesita bash (macOS o Linux)',
  );

  let root: string;
  let stagingDir: string;
  let staged: string;
  let target: string;
  let backup: string;
  let openLog: string;
  let scriptPath: string;
  let fakeBin: string;

  const makeApp = (path: string, content: string) => {
    mkdirSync(join(path, 'Contents'), { recursive: true });
    writeFileSync(join(path, 'Contents', 'version'), content);
  };
  const versionOf = (path: string) =>
    readFileSync(join(path, 'Contents', 'version'), 'utf8');

  test.beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'glassy swap '));
    stagingDir = join(root, 'carpeta de descarga');
    staged = join(stagingDir, 'YouTube Music.app');
    target = join(root, 'Mis Aplicaciones', 'YouTube Music.app');
    backup = join(root, 'Mis Aplicaciones', 'YouTube Music anterior.app');
    openLog = join(root, 'open.log');
    scriptPath = join(root, 'swap.sh');
    fakeBin = join(root, 'bin');
    makeApp(staged, 'nueva');
    makeApp(target, 'anterior');
    writeFileSync(scriptPath, MAC_SWAP_SCRIPT);
    // `open` falso: nunca se abre una app real.
    mkdirSync(fakeBin);
    writeFileSync(
      join(fakeBin, 'open'),
      '#!/bin/bash\nprintf \'%s\\n\' "$@" >> "$OPEN_LOG"\n',
    );
    chmodSync(join(fakeBin, 'open'), 0o755);
  });

  test.afterEach(() => {
    if (existsSync(stagingDir)) chmodSync(stagingDir, 0o755);
    rmSync(root, { recursive: true, force: true });
  });

  // Asíncrono para que Node recoja los procesos hijos mientras el script espera.
  const run = (pid: number, relaunch: 0 | 1, maxSeconds: number) =>
    new Promise<number | null>((resolve, reject) => {
      const child = spawn(
        'bash',
        [
          scriptPath,
          String(pid),
          staged,
          target,
          backup,
          String(relaunch),
          String(maxSeconds),
        ],
        {
          env: {
            ...process.env,
            PATH: `${fakeBin}${delimiter}${process.env.PATH}`,
            OPEN_LOG: openLog,
          },
          stdio: 'ignore',
        },
      );
      child.on('error', reject);
      child.on('exit', (code) => resolve(code));
    });

  const deadPid = () => spawnSync('true').pid;

  const expectOpened = async () => {
    await expect
      .poll(() => (existsSync(openLog) ? readFileSync(openLog, 'utf8') : ''))
      .toContain(target);
  };

  test('éxito: cambia la app y borra el backup', async () => {
    expect(await run(deadPid(), 0, 5)).toBe(0);
    expect(versionOf(target)).toBe('nueva');
    expect(existsSync(staged)).toBe(false);
    expect(existsSync(backup)).toBe(false);
    expect(existsSync(openLog)).toBe(false);
  });

  test('espera a que muera el proceso antes de cambiar la app', async () => {
    const app = spawn('sleep', ['1'], { stdio: 'ignore' });
    const started = Date.now();
    expect(await run(app.pid!, 0, 10)).toBe(0);
    expect(Date.now() - started).toBeGreaterThanOrEqual(800);
    expect(versionOf(target)).toBe('nueva');
  });

  test('con relaunch 1 abre el destino', async () => {
    expect(await run(deadPid(), 1, 5)).toBe(0);
    expect(versionOf(target)).toBe('nueva');
    await expectOpened();
  });

  test.describe('falla el segundo mv', () => {
    test.skip(process.getuid?.() === 0, 'root ignora los permisos');

    // Sin escritura en la carpeta de origen, staged no se puede mover.
    test.beforeEach(() => {
      chmodSync(stagingDir, 0o555);
    });

    test('restaura la app anterior y sale con error', async () => {
      const code = await run(deadPid(), 0, 5);
      expect(code).not.toBe(0);
      expect(code).not.toBeNull();
      expect(versionOf(target)).toBe('anterior');
      expect(existsSync(backup)).toBe(false);
      expect(existsSync(openLog)).toBe(false);
    });

    test('con relaunch 1 abre la app restaurada', async () => {
      expect(await run(deadPid(), 1, 5)).not.toBe(0);
      expect(versionOf(target)).toBe('anterior');
      await expectOpened();
    });
  });

  test('espera agotada: borra staged, no toca el destino y sale con error', async () => {
    const code = await run(process.pid, 0, 1);
    expect(code).not.toBe(0);
    expect(code).not.toBeNull();
    expect(existsSync(staged)).toBe(false);
    expect(versionOf(target)).toBe('anterior');
    expect(existsSync(backup)).toBe(false);
    expect(existsSync(openLog)).toBe(false);
  });
});
