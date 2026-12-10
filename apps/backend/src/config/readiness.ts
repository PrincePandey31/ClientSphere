import { checkDatabase } from "./database.js";
import { checkRedis } from "./redis.js";

export async function getReadiness() {
  const [database, redis] = await Promise.all([
    checkDatabase(),
    checkRedis()
  ]);

  return {
    status: database && redis ? "ready" : "unavailable",
    database: database ? "connected" : "disconnected",
    redis: redis ? "connected" : "disconnected"
  };
}
