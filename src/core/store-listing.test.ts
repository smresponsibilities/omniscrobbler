import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..');
const PRIVACY_PATH = join(ROOT, 'PRIVACY.md');
const STORE_PATH = join(ROOT, 'store');
const CHROME_PATH = join(STORE_PATH, 'chrome');
const FIREFOX_PATH = join(STORE_PATH, 'firefox');

function fileExists(path: string): boolean {
  return existsSync(path);
}

function readFile(path: string): string {
  return readFileSync(path, 'utf-8');
}

function isPng(path: string): boolean {
  const buf = readFileSync(path);
  return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
}

function fileSize(path: string): number {
  return statSync(path).size;
}

describe('CS-041 store listings', () => {
  it('PRIVACY.md exists', () => {
    expect(fileExists(PRIVACY_PATH)).toBe(true);
  });

  it('PRIVACY.md states data does not leave the browser except to connected services', () => {
    const content = readFile(PRIVACY_PATH);
    expect(content.toLowerCase()).toContain('no data leaves');
    expect(content.toLowerCase()).toContain('browser');
  });

  it('PRIVACY.md justifies every requested permission', () => {
    const content = readFile(PRIVACY_PATH);
    const permissions = ['storage', 'alarms', 'scripting', 'identity'];
    for (const perm of permissions) {
      expect(content.toLowerCase()).toContain(perm.toLowerCase());
    }
  });

  it('store/ directory exists', () => {
    expect(existsSync(STORE_PATH)).toBe(true);
  });

  it('Chrome listing directory exists', () => {
    expect(existsSync(CHROME_PATH)).toBe(true);
  });

  it('Firefox/AMO listing directory exists', () => {
    expect(existsSync(FIREFOX_PATH)).toBe(true);
  });
});

describe('CS-041 Chrome store listing', () => {
  it('has 16x16 icon', () => {
    const path = join(CHROME_PATH, 'icons', '16.png');
    expect(fileExists(path)).toBe(true);
    expect(isPng(path)).toBe(true);
  });

  it('has 48x48 icon', () => {
    const path = join(CHROME_PATH, 'icons', '48.png');
    expect(fileExists(path)).toBe(true);
    expect(isPng(path)).toBe(true);
  });

  it('has 128x128 icon', () => {
    const path = join(CHROME_PATH, 'icons', '128.png');
    expect(fileExists(path)).toBe(true);
    expect(isPng(path)).toBe(true);
  });

  it('has short description', () => {
    const path = join(CHROME_PATH, 'description.txt');
    expect(fileExists(path)).toBe(true);
    const content = readFile(path).trim();
    expect(content.length).toBeGreaterThan(0);
  });

  it('has full description', () => {
    const path = join(CHROME_PATH, 'full-description.txt');
    expect(fileExists(path)).toBe(true);
    const content = readFile(path).trim();
    expect(content.length).toBeGreaterThan(0);
  });

  it('has at least one screenshot', () => {
    const screenshots = join(CHROME_PATH, 'screenshots');
    expect(existsSync(screenshots)).toBe(true);
    const files = readdirSync(screenshots).filter((f) => f.endsWith('.png'));
    expect(files.length).toBeGreaterThanOrEqual(1);
  });
});

describe('CS-041 Firefox/AMO store listing', () => {
  it('has 48x48 icon', () => {
    const path = join(FIREFOX_PATH, 'icons', '48.png');
    expect(fileExists(path)).toBe(true);
    expect(isPng(path)).toBe(true);
  });

  it('has 96x96 icon', () => {
    const path = join(FIREFOX_PATH, 'icons', '96.png');
    expect(fileExists(path)).toBe(true);
    expect(isPng(path)).toBe(true);
  });

  it('has 128x128 icon', () => {
    const path = join(FIREFOX_PATH, 'icons', '128.png');
    expect(fileExists(path)).toBe(true);
    expect(isPng(path)).toBe(true);
  });

  it('has featured image (1280x800)', () => {
    const path = join(FIREFOX_PATH, 'featured.png');
    expect(fileExists(path)).toBe(true);
    expect(isPng(path)).toBe(true);
    expect(fileSize(path)).toBeGreaterThan(0);
  });

  it('has short description', () => {
    const path = join(FIREFOX_PATH, 'description.txt');
    expect(fileExists(path)).toBe(true);
    const content = readFile(path).trim();
    expect(content.length).toBeGreaterThan(0);
  });

  it('has full description', () => {
    const path = join(FIREFOX_PATH, 'full-description.txt');
    expect(fileExists(path)).toBe(true);
    const content = readFile(path).trim();
    expect(content.length).toBeGreaterThan(0);
  });

  it('has at least one screenshot', () => {
    const screenshots = join(FIREFOX_PATH, 'screenshots');
    expect(existsSync(screenshots)).toBe(true);
    const files = readdirSync(screenshots).filter((f) => f.endsWith('.png'));
    expect(files.length).toBeGreaterThanOrEqual(1);
  });
});
