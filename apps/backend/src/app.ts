import { extensionRoutes } from "./modules/extensions/routes.js";
import { automationRoutes } from "./modules/automation/routes.js";
import { analyticsRoutes } from "./modules/analytics/routes.js";
import { importRoutes } from "./modules/imports/routes.js";
import { workflowRoutes } from "./modules/workflow/routes.js";
import { crmRoutes } from "./modules/crm/routes.js";
import { authRoutes, securedRoutes } from "./modules/auth/routes.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { randomUUID } from "node:crypto";
import { env } from "./config/env.js";
import { getReadiness } from "./config/readiness.js";

export function createApp(readiness = getReadiness) {
  const app = express();

  app.disable("x-powered-by");
  if (process.env.TRUST_GATEWAY === "true") app.set("trust proxy", 1);

  app.use(helmet());

  app.use(cors({
    origin: env.FRONTEND_URL
  }));

  app.use((_req, res, next) => {
    res.setHeader("X-Request-ID", randomUUID());
    next();
  });

  app.use(express.json({ limit: "1mb" }));

  app.get("/", (_req, res) => {
    res.json({
      name: "ClientSphere API",
      version: "0.2.0"
    });
  });

  app.get("/health", (_req, res) => {
    res.json({
      status: "healthy",
      service: "clientsphere-api"
    });
  });

  app.get("/ready", async (_req, res) => {
    const result = await readiness();

    res.status(
      result.status === "ready" ? 200 : 503
    ).json(result);
  });

  app.use("/api/v1/auth", authRoutes);
  app.use("/api/v1/crm", extensionRoutes);
  app.use("/api/v1/crm", automationRoutes);
  app.use("/api/v1/crm", analyticsRoutes);
  app.use("/api/v1/crm", importRoutes);
  app.use("/api/v1/crm", workflowRoutes);
  app.use("/api/v1/crm", crmRoutes);
  app.use("/api/v1/crm", securedRoutes);

  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      message: "Resource not found"
    });
  });

  app.use((
    error: unknown,
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (res.headersSent) {
      return next(error);
    }

    if (error instanceof SyntaxError) {
      return res.status(400).json({
        success: false,
        message: "Invalid request body"
      });
    }

    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  });

  return app;
}

export const app = createApp();
