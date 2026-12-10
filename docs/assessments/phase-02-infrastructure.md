# Phase 2 - Core Infrastructure

## Overview

This phase establishes the database and caching infrastructure
for ClientSphere.

PostgreSQL is the primary system of record. Redis will be used
for caching and asynchronous workflow processing.

Prisma provides typed database access and migration management.

## Infrastructure

- PostgreSQL 16 with pgvector support
- Redis 7
- Docker Compose
- Persistent storage volumes
- Prisma ORM 7

## Design Decisions

PostgreSQL and Redis use separate local ports to avoid conflicts
with other development environments.

Database and Redis ports are bound to localhost.

The database connection pool limits concurrent connections.

Health checks distinguish application availability from
dependency readiness.

Environment credentials are excluded from Git.

## Verification

Run the following commands from the project root:

npm run db:validate -w @clientsphere/backend
npm run db:generate -w @clientsphere/backend
npm test
npm run test:infra -w @clientsphere/backend

The integration tests require running PostgreSQL and Redis
containers.

## Limitations

The full CRM relational model and tenant authorization will
be implemented in subsequent phases.

Redis is configured for local development only.

The pgvector image is available, but embedding storage and
retrieval are not implemented yet.
