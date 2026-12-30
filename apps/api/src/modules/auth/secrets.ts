import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';

const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

function passwordKey(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, scryptOptions, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

export const token = () => randomBytes(32).toString('base64url');
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await passwordKey(password, salt);
  return `${salt.toString('hex')}.${key.toString('hex')}`;
}

const dummySalt = randomBytes(16);
export async function verifyPassword(password: string, hash?: string) {
  const [salt, stored] = hash?.split('.') ?? [];
  const key = await passwordKey(password, salt ? Buffer.from(salt, 'hex') : dummySalt);
  return !!stored && timingSafeEqual(key, Buffer.from(stored, 'hex'));
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function encodeBase32(secret: Buffer) {
  let value = 0;
  let bits = 0;
  let output = '';
  for (const byte of secret) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

export function totp(secret: Buffer, counter: number) {
  const input = Buffer.alloc(8);
  input.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(input).digest();
  const offset = mac.readUInt8(mac.length - 1) & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export function matchingCounter(secret: Buffer, code: string, now: Date) {
  const counter = Math.floor(now.getTime() / 30_000);
  const input = Buffer.from(code);
  return [counter, counter - 1, counter + 1].find(
    (step) => step >= 0 && timingSafeEqual(input, Buffer.from(totp(secret, step))),
  );
}

export function encryptSecret(secret: Buffer, key: Buffer, userId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(userId));
  return Buffer.concat([iv, cipher.update(secret), cipher.final(), cipher.getAuthTag()]).toString(
    'base64',
  );
}

export function decryptSecret(value: string, key: Buffer, userId: string) {
  const payload = Buffer.from(value, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key, payload.subarray(0, 12));
  cipher.setAAD(Buffer.from(userId));
  cipher.setAuthTag(payload.subarray(-16));
  return Buffer.concat([cipher.update(payload.subarray(12, -16)), cipher.final()]);
}
