/**
 * Base Update Provider
 *
 * Abstract interface for update providers.
 */

import type { UpdateInfo, ProgressInfo } from '../types';

export type ProgressCallback = (progress: ProgressInfo) => void;

/**
 * Update provider interface
 */
export interface UpdateProvider {
  /**
   * Get the latest version info
   */
  getLatestVersion(): Promise<UpdateInfo | null>;

  /**
   * Download an update
   */
  downloadUpdate(
    info: UpdateInfo,
    destPath: string,
    onProgress?: ProgressCallback
  ): Promise<string>;

  /**
   * Get the download URL for a specific file
   */
  getDownloadUrl(file: { url: string }): string;
}

/**
 * Base provider with common functionality
 */
export abstract class BaseProvider implements UpdateProvider {
  protected channel: string;
  protected platform: string;
  protected arch: string;

  constructor(channel = 'stable') {
    this.channel = channel;
    this.platform = process.platform;
    this.arch = process.arch;
  }

  abstract getLatestVersion(): Promise<UpdateInfo | null>;
  abstract getDownloadUrl(file: { url: string }): string;

  /**
   * Download a file with progress tracking
   */
  async downloadUpdate(
    info: UpdateInfo,
    destPath: string,
    onProgress?: ProgressCallback
  ): Promise<string> {
    // Find the appropriate file for this platform
    const file = this.findPlatformFile(info.files);
    if (!file) {
      throw new Error(`No update file found for ${this.platform}-${this.arch}`);
    }

    const url = this.getDownloadUrl(file);
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(`Failed to download update: ${response.status}`);
    }

    const contentLength = parseInt(response.headers.get('content-length') || '0', 10);
    const reader = response.body?.getReader();

    if (!reader) {
      throw new Error('Failed to get response reader');
    }

    const chunks: Uint8Array[] = [];
    let transferred = 0;
    let lastUpdate = Date.now();
    let lastTransferred = 0;

    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      chunks.push(value);
      transferred += value.length;

      // Report progress (throttled to every 100ms)
      const now = Date.now();
      if (onProgress && now - lastUpdate >= 100) {
        const elapsed = (now - lastUpdate) / 1000;
        const bytesPerSecond = (transferred - lastTransferred) / elapsed;

        onProgress({
          total: contentLength || file.size,
          transferred,
          percent: contentLength ? (transferred / contentLength) * 100 : 0,
          bytesPerSecond,
        });

        lastUpdate = now;
        lastTransferred = transferred;
      }
    }

    // Combine chunks and write to file
    const data = new Uint8Array(transferred);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.length;
    }

    await Bun.write(destPath, data);

    // Verify checksum
    if (file.sha512) {
      const hash = new Bun.CryptoHasher('sha512');
      hash.update(data);
      const computed = hash.digest('hex');

      if (computed !== file.sha512) {
        throw new Error('Download checksum mismatch');
      }
    }

    return destPath;
  }

  /**
   * Find the update file for the current platform
   */
  protected findPlatformFile(files: UpdateInfo['files']): UpdateInfo['files'][0] | null {
    const platformPatterns: Record<string, string[]> = {
      darwin: ['darwin', 'mac', 'macos', 'osx'],
      win32: ['win32', 'win', 'windows'],
      linux: ['linux'],
    };

    const archPatterns: Record<string, string[]> = {
      x64: ['x64', 'x86_64', 'amd64'],
      arm64: ['arm64', 'aarch64'],
      arm: ['arm', 'armv7l'],
    };

    const platform = platformPatterns[this.platform] || [this.platform];
    const arch = archPatterns[this.arch] || [this.arch];

    // Try to find exact match first
    for (const file of files) {
      const urlLower = file.url.toLowerCase();
      const hasPlatform = platform.some((p) => urlLower.includes(p));
      const hasArch = arch.some((a) => urlLower.includes(a));

      if (hasPlatform && hasArch) {
        return file;
      }
    }

    // Fall back to platform-only match
    for (const file of files) {
      const urlLower = file.url.toLowerCase();
      const hasPlatform = platform.some((p) => urlLower.includes(p));

      if (hasPlatform) {
        return file;
      }
    }

    // Return first file as last resort
    return files[0] || null;
  }

  /**
   * Compare two version strings (delegates to standalone utility).
   * Returns: -1 if a < b, 0 if a == b, 1 if a > b
   * Pre-release versions sort before their release: 1.0.0-alpha < 1.0.0
   */
  compareVersions(a: string, b: string): number {
    return compareVersions(a, b);
  }
}

/**
 * Parse a version string into its release numbers and pre-release identifiers.
 * A leading "v" and build metadata ("+build.5") are dropped.
 */
export function parseVersion(version: string): { release: number[]; pre: string[] } {
  const core = version.replace(/^v/, '').split('+', 1)[0] ?? '';
  const dashIdx = core.indexOf('-');
  const release = dashIdx === -1 ? core : core.slice(0, dashIdx);
  const pre = dashIdx === -1 ? '' : core.slice(dashIdx + 1);
  return {
    release: release.split('.').map((part) => parseInt(part, 10) || 0),
    pre: pre === '' ? [] : pre.split('.'),
  };
}

/**
 * Compare two version strings by SemVer precedence.
 * Returns: -1 if a < b, 0 if a == b, 1 if a > b
 * Pre-release versions sort before their release: 1.0.0-alpha < 1.0.0
 * Missing release parts count as zero: 1.0 == 1.0.0
 */
export function compareVersions(a: string, b: string): number {
  const versionA = parseVersion(a);
  const versionB = parseVersion(b);

  const releaseLength = Math.max(versionA.release.length, versionB.release.length);
  for (let i = 0; i < releaseLength; i++) {
    const numA = versionA.release[i] ?? 0;
    const numB = versionB.release[i] ?? 0;
    if (numA !== numB) return numA > numB ? 1 : -1;
  }

  if (versionA.pre.length === 0 || versionB.pre.length === 0) {
    return Math.sign(versionB.pre.length - versionA.pre.length);
  }

  const shared = Math.min(versionA.pre.length, versionB.pre.length);
  for (let i = 0; i < shared; i++) {
    const cmp = comparePreRelease(versionA.pre[i]!, versionB.pre[i]!);
    if (cmp !== 0) return cmp;
  }
  return Math.sign(versionA.pre.length - versionB.pre.length);
}

/** Numbers compare by value and sort before names, which compare by character code. */
function comparePreRelease(a: string, b: string): number {
  if (a === b) return 0;
  const numericA = /^\d+$/.test(a);
  const numericB = /^\d+$/.test(b);
  if (numericA !== numericB) return numericA ? -1 : 1;
  // The longer number is the larger one. Number() would round the ones past 2^53.
  if (numericA && a.length !== b.length) return a.length < b.length ? -1 : 1;
  return a < b ? -1 : 1;
}
