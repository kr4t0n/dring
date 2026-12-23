import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createS3Service, sanitizeS3Key } from './s3.js';

describe('sanitizeS3Key', () => {
  it('strips leading slashes and accepts normal nested keys', () => {
    expect(sanitizeS3Key('/previews/deck-1/slide-0.svg')).toBe('previews/deck-1/slide-0.svg');
    expect(sanitizeS3Key('sources/abc.pptx')).toBe('sources/abc.pptx');
  });

  it('rejects path traversal and empty keys', () => {
    expect(() => sanitizeS3Key('../secret')).toThrow();
    expect(() => sanitizeS3Key('foo/../bar')).toThrow();
    expect(() => sanitizeS3Key('   ')).toThrow();
  });
});

describe('createS3Service presigning', () => {
  it('signs PUT URLs against S3_PUBLIC_ENDPOINT and sanitizes keys', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      S3_ENDPOINT: 'http://s3-internal:9000',
      S3_PUBLIC_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
      S3_REGION: 'us-west-004',
      S3_BUCKET: 'kyles-dring',
      S3_ACCESS_KEY_ID: 'test-access-key',
      S3_SECRET_ACCESS_KEY: 'test-secret-key',
      S3_FORCE_PATH_STYLE: 'true',
      S3_PRESIGN_TTL_SECONDS: '900',
    });
    const s3 = createS3Service(config);

    const url = await s3.getPresignedPutUrl({
      key: '/artifacts/sample/test/page_0001.jpg',
      contentType: 'image/jpeg',
    });
    expect(url).toContain('https://s3.us-west-004.backblazeb2.com/kyles-dring/artifacts/sample/test/page_0001.jpg');
    expect(url).toContain('X-Amz-Signature=');
    expect(url).not.toContain('x-amz-checksum-');

    await expect(
      s3.getPresignedPutUrl({ key: '../escape.jpg', contentType: 'image/jpeg' }),
    ).rejects.toThrow(/Invalid S3 object key/);
  });
});
