import type { UserRole } from "@prisma/client";

/**
 * Role → permission matrix. Resource-level checks (is this company/project
 * assigned to the user?) are applied on top of this in lib/services.
 */
export const PERMISSIONS = {
  "company.create": ["SUPER_ADMIN"],
  "company.update": ["SUPER_ADMIN", "MANAGER"],
  "company.delete": ["SUPER_ADMIN"],
  "company.members": ["SUPER_ADMIN", "MANAGER"],
  "website.manage": ["SUPER_ADMIN", "MANAGER"],
  "project.manage": ["SUPER_ADMIN", "MANAGER"],
  "user.manage": ["SUPER_ADMIN"],
  "user.viewTeam": ["SUPER_ADMIN", "MANAGER"],
  "task.create": ["SUPER_ADMIN", "MANAGER", "MEMBER"],
  "task.assign": ["SUPER_ADMIN", "MANAGER"],
  "task.approve": ["SUPER_ADMIN", "MANAGER"],
  "task.delete": ["SUPER_ADMIN", "MANAGER"],
  "integration.manage": ["SUPER_ADMIN"],
  "integration.view": ["SUPER_ADMIN", "MANAGER"],
  "audit.viewAll": ["SUPER_ADMIN"],
  "audit.viewCompany": ["SUPER_ADMIN", "MANAGER"],
  "settings.manage": ["SUPER_ADMIN"],
  "report.view": ["SUPER_ADMIN", "MANAGER", "MEMBER"],
} as const satisfies Record<string, readonly UserRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: UserRole, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly UserRole[]).includes(role);
}

export const ROLE_LABEL: Record<UserRole, string> = {
  SUPER_ADMIN: "Super Admin",
  MANAGER: "Manager",
  MEMBER: "Team Member",
};
