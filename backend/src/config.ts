import crypto from 'crypto';

const env = process.env;

export const config = {
  env: env.NODE_ENV ?? 'development',
  port: Number(env.PORT ?? 4000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/carelux',
  jwtSecret: env.JWT_SECRET ?? '',
  accessTtlSec: 15 * 60,
  refreshTtlDays: 30,
  otpTtlSec: 5 * 60,
  uploadDir: env.UPLOAD_DIR ?? './uploads',
  maxUploadBytes: 25 * 1024 * 1024,
};

export const isProd = config.env === 'production';

if (isProd && config.jwtSecret.length < 32) {
  throw new Error('JWT_SECRET (min 32 chars) is required in production');
}
if (!config.jwtSecret) {
  // Development only: random per boot, so tokens die on restart.
  config.jwtSecret = crypto.randomBytes(32).toString('hex');
}
