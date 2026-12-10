import express from "express";
import cors from "cors";
import helmet from "helmet";
import { randomUUID } from "node:crypto";

export const app = express();

app.disable("x-powered-by");

app.use(helmet());

app.use(cors({
  origin: process.env.FRONTEND_URL || "http://localhost:3010"
}));

app.use(express.json({ limit: "1mb" }));

app.use((_req, res, next) => {
  res.setHeader("X-Request-ID", randomUUID());
  next();
});

app.get("/", (_req, res) => {
  res.json({
    name: "ClientSphere API",
    version: "0.1.0"
  });
});

app.get("/health", (_req, res) => {
  res.json({
    status: "healthy",
    service: "clientsphere-api"
  });
});

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "Resource not found"
  });
});
