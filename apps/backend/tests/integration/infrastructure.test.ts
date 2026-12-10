import { test, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { app } from "../../src/app.js";
import { prisma } from "../../src/config/database.js";
import { redis } from "../../src/config/redis.js";

after(async () => {
  redis.disconnect();
  await prisma.$disconnect();
});

test("PostgreSQL connection works", async () => {
  const result = await prisma.$queryRaw`SELECT 1 AS value`;
  assert.ok(Array.isArray(result));
  assert.equal(result.length, 1);
});

test("Redis supports storing and retrieving data", async () => {
  const key = `clientsphere:test:${randomUUID()}`;

  try {
    await redis.set(key, "working", "EX", 60);
    assert.equal(await redis.get(key), "working");
  } finally {
    await redis.del(key);
  }
});

test("API is ready with real infrastructure", async () => {
  const response = await request(app).get("/ready");

  assert.equal(response.status, 200);
  assert.equal(response.body.database, "connected");
  assert.equal(response.body.redis, "connected");
});
