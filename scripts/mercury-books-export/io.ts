// File and date helpers. Writes go to a temp file and are renamed into place,
// so an interrupted run never leaves a half-written file that looks complete.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.partial`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

export function writeJson(path: string, data: unknown): void {
  atomicWrite(path, JSON.stringify(data, null, 2) + '\n');
}

export function writeText(path: string, content: string): void {
  atomicWrite(path, content);
}

export function writeJsonl(path: string, rows: unknown[]): void {
  atomicWrite(path, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export function readJsonl<T>(path: string): T[] {
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as T);
}

export function countJsonl(path: string): number {
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).length;
}

export { existsSync };

/** All files under dir (recursive), excluding temp files. */
export function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listFiles(full);
    return name.endsWith('.partial') ? [] : [full];
  });
}

export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function relativeTo(root: string, path: string): string {
  return relative(root, path);
}

// ---- dates (UTC, YYYY-MM-DD) ----

export const isoDate = (d: Date): string => d.toISOString().slice(0, 10);

export function todayUtc(): string {
  return isoDate(new Date());
}

export interface Window {
  label: string; // "2024-03" or "2024"
  start: string;
  end: string;
}

function clampWindow(label: string, start: string, end: string, from: string, to: string): Window {
  return { label, start: start < from ? from : start, end: end > to ? to : end };
}

/** Calendar months overlapping [from, to], clamped to the range. */
export function monthWindows(from: string, to: string): Window[] {
  const out: Window[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  while (`${y}-${String(m).padStart(2, '0')}` <= to.slice(0, 7)) {
    const label = `${y}-${String(m).padStart(2, '0')}`;
    const last = isoDate(new Date(Date.UTC(y, m, 0)));
    out.push(clampWindow(label, `${label}-01`, last, from, to));
    m === 12 ? ((y += 1), (m = 1)) : (m += 1);
  }
  return out;
}

/** Calendar years overlapping [from, to], clamped to the range. */
export function yearWindows(from: string, to: string): Window[] {
  const out: Window[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    out.push(clampWindow(String(y), `${y}-01-01`, `${y}-12-31`, from, to));
  }
  return out;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Dollars (2-decimal number) to integer cents, avoiding float drift in sums. */
export const toCents = (amount: number): number => Math.round(amount * 100);
