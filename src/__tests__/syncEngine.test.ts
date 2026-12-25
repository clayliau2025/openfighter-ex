import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const TOOL = path.join(process.cwd(), 'scripts', 'forge', 'sync-engine.mjs');
const FIVE = ['one', 'two', 'three', 'four', 'five'];
let tmp: string;
let engine: string;
let game: string;
let base: string;

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], { cwd, encoding: 'utf8' });
  if (r.status) throw new Error(r.stderr);
  return r.stdout.trim();
}
function write(repo: string, files: Record<string, string | Buffer>): void {
  for (const [file, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), data);
  }
}
function commit(repo: string, files: Record<string, string | Buffer>): string {
  write(repo, files);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'x');
  return git(repo, 'rev-parse', 'HEAD');
}
const lines = (changes: Record<number, string> = {}) => FIVE.map((l, i) => changes[i] ?? l).join('\n') + '\n';
const sync = (...args: string[]) => spawnSync(process.execPath, [TOOL, '--to', game, ...args], { cwd: engine, encoding: 'utf8' });
const outDir = () => `${game}-sync-${git(engine, 'rev-parse', 'HEAD').slice(0, 7)}`;
const read = (file: string) => fs.readFileSync(path.join(outDir(), file), 'utf8');

describe('engine sync', () => {
  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ofex-sync-test-')));
    engine = path.join(tmp, 'engine');
    game = path.join(tmp, 'game');
    for (const repo of [engine, game]) {
      fs.mkdirSync(repo);
      git(repo, 'init', '-q');
      git(repo, 'config', 'user.name', 't');
      git(repo, 'config', 'user.email', 't@t.invalid');
    }
    const start = { 'src/a.ts': lines(), 'src/same.ts': 'old\n', 'packs/p/x.json': '{}' };
    base = commit(engine, start);
    commit(game, { ...start, 'src/a.ts': lines({ 0: 'mygame' }), 'src/mygame.ts': 'private\n' });
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('merges both sides on a new branch and leaves the game folder alone', () => {
    commit(engine, { 'src/a.ts': lines({ 4: 'engine' }), 'src/same.ts': 'new\n', 'src/features/f/f.ts': 'f\n', 'packs/p/x.json': '{"a":1}' });
    write(game, { 'src/same.ts': 'editing right now\n' });
    const before = git(game, 'rev-parse', 'HEAD');

    expect(sync('--base', base).status).toBe(0);
    expect(fs.existsSync(outDir())).toBe(false);

    const r = sync('--base', base, '--apply');
    expect(r.status, r.stderr).toBe(0);
    expect(read('src/a.ts')).toBe(lines({ 0: 'mygame', 4: 'engine' }));
    expect(read('src/same.ts')).toBe('new\n');
    expect(read('src/features/f/f.ts')).toBe('f\n');
    expect(read('packs/p/x.json')).toBe('{}');
    expect(read('src/mygame.ts')).toBe('private\n');
    expect(git(outDir(), 'status', '--porcelain')).toBe('');
    expect(git(game, 'rev-parse', 'HEAD')).toBe(before);
    expect(fs.readFileSync(path.join(game, 'src/same.ts'), 'utf8')).toBe('editing right now\n');
  });

  it('remembers the last sync, so the next one needs no --base and only brings what is new', () => {
    commit(engine, { 'src/a.ts': lines({ 4: 'engine' }) });
    expect(sync().stderr).toContain('--base');
    sync('--base', base, '--apply');
    git(game, 'merge', '-q', '--ff-only', git(outDir(), 'rev-parse', 'HEAD'));
    expect(sync().stdout).toContain('已經是最新版');
    commit(engine, { 'src/new.ts': 'n\n' });
    const next = sync();
    expect(next.stdout).toContain('src/new.ts');
    expect(next.stdout).not.toContain('src/a.ts');
  });

  it('stops on a conflict without committing, and keeps the game’s own pictures', () => {
    const png = (n: number) => Buffer.from([0x89, 0x50, 0, n]);
    write(engine, { 'src/i.png': png(2) });
    write(game, { 'src/i.png': png(3) });
    commit(game, {});
    commit(engine, { 'src/a.ts': lines({ 0: 'engine' }) });
    const r = sync('--base', base, '--apply');
    expect(r.status).toBe(2);
    expect(r.stdout).toMatch(/src\/a\.ts（1 處）[\s\S]*src\/i\.png/);
    expect(read('src/a.ts')).toContain('<<<<<<<');
    expect(fs.readFileSync(path.join(outDir(), 'src/i.png'))).toEqual(png(3));
    expect(git(outDir(), 'log', '--format=%s', '-1')).toBe('x');

    git(game, 'worktree', 'remove', '--force', outDir());
    git(game, 'branch', '-D', `sync/engine-${git(engine, 'rev-parse', 'HEAD').slice(0, 7)}`);
    expect(sync('--base', base, '--apply', '--keep', 'src/a.ts,src/i.png').status).toBe(0);
    expect(read('src/a.ts')).toBe(lines({ 0: 'mygame' }));
  });

  it('shares new commands but keeps each game’s name and its own commands', () => {
    const pkg = (name: string, scripts: Record<string, string>) => ({ 'package.json': JSON.stringify({ name, scripts }) });
    base = commit(engine, pkg('engine', { a: '1', b: '1' }));
    commit(game, pkg('mygame', { a: 'mine', b: '1' }));
    commit(engine, { ...pkg('engine2', { a: '2', b: '2', tool: 'node scripts/tool.mjs', gone: 'node scripts/none.mjs' }), 'scripts/tool.mjs': '' });
    expect(sync('--base', base, '--apply').status).toBe(0);
    expect(JSON.parse(read('package.json'))).toEqual({ name: 'mygame', scripts: { a: 'mine', b: '2', tool: 'node scripts/tool.mjs' } });
  });

  it('refuses to write through a link that leaves the folder', () => {
    fs.mkdirSync(path.join(tmp, 'outside'));
    fs.symlinkSync(path.join(tmp, 'outside'), path.join(game, 'src/features'));
    commit(game, {});
    commit(engine, { 'src/features/f.ts': 'f\n' });
    expect(sync('--base', base, '--apply').status).toBe(1);
    expect(fs.readdirSync(path.join(tmp, 'outside'))).toEqual([]);
  });
});
