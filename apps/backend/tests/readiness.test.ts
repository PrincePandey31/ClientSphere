import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createApp } from "../src/app.js";

test("Readiness returns 200 when dependencies are available", async () => {
  const app = createApp(async () => ({
    status: "ready",
    database: "connected",
    redis: "connected"
  }));

  const response = await request(app).get("/ready");

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "ready");
});

test("Readiness returns 503 during database failure", async () => {
  const app = createApp(async () => ({
    status: "unavailable",
    database: "disconnected",
    redis: "connected"
  }));

  const response = await request(app).get("/ready");

  assert.equal(response.status, 503);
});

test("Readiness returns 503 during Redis failure", async () => {
  const app = createApp(async () => ({
    status: "unavailable",
    database: "connected",
    redis: "disconnected"
  }));

  const response = await request(app).get("/ready");

  assert.equal(response.status, 503);
});
