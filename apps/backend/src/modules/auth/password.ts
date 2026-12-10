import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, options, (err, key) => err ? reject(err) : resolve(key));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

export async function verifyPassword(password: string, encoded: string | null) {
  const valid = encoded !== null && /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(encoded);
  const parts = valid ? encoded!.split("$") : ["scrypt", "0".repeat(32), "0".repeat(128)];
  const actual = await derive(password, Buffer.from(parts[1], "hex"));
  const equal = timingSafeEqual(actual, Buffer.from(parts[2], "hex"));
  return valid && equal;
}
