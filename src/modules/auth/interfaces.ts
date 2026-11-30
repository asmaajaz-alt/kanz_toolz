export const ACCESS_TOKEN_ALGORITHM = 'HS256';
export const accountRoles = ['CLIENT', 'ADMIN', 'EMPLOYEE', 'SUPER_ADMIN'] as const;
export type AccountRole = (typeof accountRoles)[number];

export interface AccessTokenPayload {
  sub: string;
  roles: string[];
  permissions: string[];
  employeeId: string | null;
}