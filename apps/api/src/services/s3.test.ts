import { describe, expect, it } from 'vitest';
import { sanitizeS3Key } from './s3.js';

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
