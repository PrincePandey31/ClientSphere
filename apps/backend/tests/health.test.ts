import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { app } from "../src/app.js";

test("API health endpoint is available", async () => {
  const response = await request(app).get("/health");

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "healthy");
  assert.ok(response.headers["x-request-id"]);
});

test("Unknown routes return 404", async () => {
  const response = await request(app).get("/unknown");

  assert.equal(response.status, 404);
  assert.equal(response.body.success, false);
});
