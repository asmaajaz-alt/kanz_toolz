export interface AccessTokenPayload {
  sub: string;
  roles: string[];
  permissions: string[];
  employeeId: string | null;
  jti: string;
  exp: number;
}
