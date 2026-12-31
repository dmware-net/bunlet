import { describe, expect, test } from 'bun:test';
import { compareVersions } from './base';

describe('compareVersions', () => {
  test('ignores build metadata', () => {
    expect(compareVersions('1.0.0+build.5', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0+build.5', '1.0.0+build.6')).toBe(0);
    expect(compareVersions('1.0.0-rc.1+build-5', '1.0.0-rc.1')).toBe(0);
    expect(compareVersions('1.0.1+build.5', '1.0.0')).toBe(1);
  });

  test('compares release numbers by value', () => {
    expect(compareVersions('v1.2.0', '1.1.9')).toBe(1);
    expect(compareVersions('1.10.0', '1.9.0')).toBe(1);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
  });

  test('orders pre-releases as SemVer does', () => {
    const ordered = [
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-beta.9007199254740992',
      '1.0.0-beta.9007199254740993',
      '1.0.0-rc.1',
      '1.0.0',
    ];
    ordered.forEach((a, i) => {
      ordered.forEach((b, j) => {
        expect(`${a} ${compareVersions(a, b)} ${b}`).toBe(`${a} ${Math.sign(i - j)} ${b}`);
      });
    });
  });

  test('orders letters by character code and keeps dashes in an identifier', () => {
    expect(compareVersions('1.0.0-Beta', '1.0.0-alpha')).toBe(-1);
    expect(compareVersions('1.0.0-pre-2', '1.0.0-pre-1')).toBe(1);
  });
});
