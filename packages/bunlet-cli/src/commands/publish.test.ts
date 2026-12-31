import { describe, expect, test } from 'bun:test';
import { buildS3UploadArgs } from './publish';

describe('buildS3UploadArgs', () => {
  test('passes each value as its own argument', () => {
    const file = { name: 'My App $(x) & y.dmg', path: '/tmp/out/My App $(x) & y.dmg' };
    expect(buildS3UploadArgs('my-bucket', 'eu-west-1', file)).toEqual([
      's3',
      'cp',
      '/tmp/out/My App $(x) & y.dmg',
      's3://my-bucket/My App $(x) & y.dmg',
      '--region',
      'eu-west-1',
    ]);
  });

  test('accepts the default region', () => {
    expect(() => buildS3UploadArgs('releases.example.com', 'us-east-1', { name: 'a', path: 'a' })).not.toThrow();
  });

  test('rejects malformed bucket names', () => {
    for (const bucket of ['', 'a', 'Bucket', 'b"; echo x', '--endpoint-url=x', 'my bucket']) {
      expect(() => buildS3UploadArgs(bucket, 'us-east-1', { name: 'a', path: 'a' })).toThrow(/bucket/);
    }
  });

  test('rejects malformed regions', () => {
    for (const region of ['', 'us-east-1; echo x', '--profile', 'US-EAST-1', 'us east 1']) {
      expect(() => buildS3UploadArgs('my-bucket', region, { name: 'a', path: 'a' })).toThrow(/region/);
    }
  });
});
