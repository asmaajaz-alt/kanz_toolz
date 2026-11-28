import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AccessTokenPayload } from './interfaces';

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AccessTokenPayload =>
    context.switchToHttp().getRequest<{ user: AccessTokenPayload }>().user,
);
