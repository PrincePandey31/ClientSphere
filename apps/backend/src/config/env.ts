import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum([
    "development",
    "test",
    "production"
  ]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5010),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  FRONTEND_URL: z.string().url().default("http://localhost:3010"),
  INTELLIGENCE_URL: z.string().url().default("http://localhost:8010"),
  JWT_SECRET: z.string().min(32),
  AI_ENABLED: z.enum(["true", "false"]).default("false"),
  AI_PROVIDER: z.string().default("mock")
});

const result = schema.safeParse(process.env);

if (!result.success) {
  const fields = result.error.issues.map(
    issue => issue.path.join(".")
  );

  throw new Error(
    `Invalid environment configuration: ${fields.join(", ")}`
  );
}

export const env = result.data;
