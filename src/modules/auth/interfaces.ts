export interface AccessTokenPayload {
  sub: string;
  roles: string[];
  permissions: string[];
  provider: boolean;
  employeeId: string | null;
}
