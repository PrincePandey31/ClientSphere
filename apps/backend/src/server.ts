import { app } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./config/database.js";
import { redis } from "./config/redis.js";

const server = app.listen(env.PORT, () => {
  console.log(`ClientSphere API running on port ${env.PORT}`);
});

let stopping = false;

function shutdown() {
  if (stopping) return;
  stopping = true;

  const timeout = setTimeout(() => {
    process.exit(1);
  }, 10000);

  timeout.unref();

  server.close(async () => {
    try {
      redis.disconnect();
      await prisma.$disconnect();
      clearTimeout(timeout);
      process.exit(0);
    } catch {
      process.exit(1);
    }
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
