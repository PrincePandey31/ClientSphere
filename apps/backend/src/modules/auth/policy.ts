import type { UserRole } from "../../generated/prisma/client.js";

export type Actor = { id: string; organizationId: string; role: UserRole; teamIds: string[] };
export type RecordKind = "lead" | "contact" | "company" | "opportunity";
export type OwnedRecord = { organizationId: string; ownerId: string; teamId: string | null; members?: { userId: string; role: "COLLABORATOR" | "VIEWER" }[] };

export function canUseKind(actor: Actor, kind: RecordKind, write = false) {
  if (actor.role === "CRM_ADMIN" || actor.role === "SALES_MANAGER" || actor.role === "SALES_REP") return true;
  if (actor.role === "MARKETING") return kind === "lead" || (!write && (kind === "contact" || kind === "company"));
  return !write && (kind === "contact" || kind === "company");
}

export function canAccess(actor: Actor, kind: RecordKind, record: OwnedRecord, write = false) {
  if (record.organizationId !== actor.organizationId || !canUseKind(actor, kind, write)) return false;
  if (actor.role === "CRM_ADMIN") return true;
  if (record.ownerId === actor.id) return true;
  const teamMatch = record.teamId !== null && actor.teamIds.includes(record.teamId);
  if (teamMatch && (!write || actor.role === "SALES_MANAGER")) return true;
  return kind === "opportunity" && Boolean(record.members?.some(m => m.userId === actor.id && (!write || m.role === "COLLABORATOR")));
}

export function canViewAmount(actor: Actor) {
  return ["CRM_ADMIN", "SALES_MANAGER", "SALES_REP"].includes(actor.role);
}
