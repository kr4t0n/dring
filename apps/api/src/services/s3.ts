import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { AppConfig } from '../config.js';

export interface S3Service {
  readonly bucket: string;
  ensureBucket(): Promise<void>;
  objectExists(key: string): Promise<boolean>;
  putObject(params: { key: string; body: Buffer | string; contentType: string }): Promise<void>;
  getPresignedGetUrl(key: string, ttlSeconds?: number): Promise<string>;
  getPresignedPutUrl(params: {
    key: string;
    contentType: string;
    ttlSeconds?: number;
  }): Promise<string>;
}

export function sanitizeS3Key(key: string): string {
  const normalized = key.trim().replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
    throw new Error(`Invalid S3 object key: ${key}`);
  }
  return normalized;
}

export function createS3Service(config: AppConfig): S3Service {
  const credentials = {
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
  };

  const internalClient = new S3Client({
    region: config.S3_REGION,
    endpoint: config.S3_ENDPOINT,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    credentials,
    // Avoid AWS SDK v3 default flexible CRC32 checksums on presigned PUTs and
    // S3-compatible providers (RustFS, MinIO, Backblaze B2, R2).
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });

  // Separate client targeting browser-reachable endpoint so SigV4 Host header matches browser URLs.
  const publicClient = new S3Client({
    region: config.S3_REGION,
    endpoint: config.S3_PUBLIC_ENDPOINT_RESOLVED,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    credentials,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });

  return {
    bucket: config.S3_BUCKET,

    async ensureBucket() {
      try {
        await internalClient.send(new HeadBucketCommand({ Bucket: config.S3_BUCKET }));
      } catch {
        await internalClient.send(new CreateBucketCommand({ Bucket: config.S3_BUCKET }));
      }
    },

    async objectExists(key: string) {
      const safeKey = sanitizeS3Key(key);
      try {
        await internalClient.send(new HeadObjectCommand({ Bucket: config.S3_BUCKET, Key: safeKey }));
        return true;
      } catch {
        return false;
      }
    },

    async putObject({ key, body, contentType }) {
      const safeKey = sanitizeS3Key(key);
      await internalClient.send(
        new PutObjectCommand({
          Bucket: config.S3_BUCKET,
          Key: safeKey,
          Body: body,
          ContentType: contentType,
        }),
      );
    },

    async getPresignedGetUrl(key: string, ttlSeconds = config.S3_PRESIGN_TTL_SECONDS) {
      const safeKey = sanitizeS3Key(key);
      const command = new GetObjectCommand({
        Bucket: config.S3_BUCKET,
        Key: safeKey,
      });
      return getSignedUrl(publicClient, command, { expiresIn: ttlSeconds });
    },

    async getPresignedPutUrl({ key, contentType, ttlSeconds = config.S3_PRESIGN_TTL_SECONDS }) {
      const safeKey = sanitizeS3Key(key);
      const command = new PutObjectCommand({
        Bucket: config.S3_BUCKET,
        Key: safeKey,
        ContentType: contentType,
      });
      return getSignedUrl(publicClient, command, { expiresIn: ttlSeconds });
    },
  };
}
