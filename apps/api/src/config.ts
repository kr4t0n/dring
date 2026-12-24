import 'dotenv/config';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  API_HOST: z.string().default('0.0.0.0'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://dring:dring_dev_password_change_me@localhost:5432/dring'),
  JWT_SECRET: z
    .string()
    .min(16)
    .default('replace_with_a_long_random_dev_secret_at_least_32_chars'),
  SESSION_COOKIE_NAME: z.string().min(1).default('dring_session'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  REGISTER_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(5),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1000).default(20),
  ADMIN_EMAIL: z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? v.trim().toLowerCase() : undefined)),
  ADMIN_PASSWORD: z
    .string()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  ADMIN_API_TOKEN: z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : undefined)),
  S3_ENDPOINT: z.string().url().default('http://localhost:9000'),
  S3_PUBLIC_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().min(1).default('dring-artifacts'),
  S3_ACCESS_KEY_ID: z.string().min(1).default('dring_minio_user'),
  S3_SECRET_ACCESS_KEY: z.string().min(1).default('dring_minio_password_change_me'),
  S3_FORCE_PATH_STYLE: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  S3_PRESIGN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
});

export type AppConfig = z.infer<typeof EnvSchema> & {
  S3_PUBLIC_ENDPOINT_RESOLVED: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.parse(env);
  if (parsed.NODE_ENV === 'production' && parsed.JWT_SECRET.includes('replace_with')) {
    throw new Error('JWT_SECRET must be set to a strong random value in production');
  }
  if (parsed.ADMIN_API_TOKEN && parsed.ADMIN_API_TOKEN.length < 16) {
    throw new Error('ADMIN_API_TOKEN must be at least 16 characters long when configured');
  }
  return {
    ...parsed,
    S3_PUBLIC_ENDPOINT_RESOLVED: parsed.S3_PUBLIC_ENDPOINT ?? parsed.S3_ENDPOINT,
  };
}
