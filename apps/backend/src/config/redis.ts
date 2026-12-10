import { Redis } from "ioredis";
import { env } from "./env.js";

export const redis = new Redis(env.REDIS_URL, {
  lazyConnect: true,
  connectTimeout: 3000,
  commandTimeout: 3000,
  maxRetriesPerRequest: 1,
  retryStrategy(times) {
    return Math.min(times * 200, 2000);
  }
});

redis.on("error", () => {
  console.error("Redis connection unavailable");
});

export async function checkRedis(): Promise<boolean> {
  try {
    return await redis.ping() === "PONG";
  } catch {
    return false;
  }
}
