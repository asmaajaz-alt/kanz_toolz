import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

interface ErrorBody {
  code: string;
  message: string;
  details: unknown;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();
    const body = this.toErrorBody(exception);

    if (body.status >= 500) {
      this.logger.error(
        `${request.method} ${request.url} ${body.status} ${body.message}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    } else {
      this.logger.warn(
        `${request.method} ${request.url} ${body.status} ${body.code}`,
      );
    }

    response.status(body.status).json({
      error: {
        code: body.code,
        message: body.message,
        details: body.details,
      },
    });
  }

  private toErrorBody(exception: unknown): ErrorBody & { status: number } {
    if (exception instanceof HttpException) {
      return this.fromHttpException(exception);
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
      details: null,
    };
  }

  private fromHttpException(
    exception: HttpException,
  ): ErrorBody & { status: number } {
    const status = exception.getStatus();
    const raw = exception.getResponse();

    if (typeof raw === 'string') {
      return {
        status,
        code: codeForStatus(status),
        message: raw,
        details: null,
      };
    }

    const body = raw as Record<string, unknown>;
    if (typeof body.code === 'string' && typeof body.message === 'string') {
      return {
        status,
        code: body.code,
        message: body.message,
        details: body.details ?? null,
      };
    }

    if (Array.isArray(body.message)) {
      return {
        status,
        code: 'VALIDATION_ERROR',
        message: 'The supplied data is invalid',
        details: body.message,
      };
    }

    return {
      status,
      code: codeForStatus(status),
      message:
        typeof body.message === 'string' ? body.message : exception.message,
      details: null,
    };
  }
}

function codeForStatus(status: number): string {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return 'BAD_REQUEST';
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHORIZED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'NOT_FOUND';
    case HttpStatus.CONFLICT:
      return 'CONFLICT';
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return 'VALIDATION_ERROR';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'TOO_MANY_REQUESTS';
    case HttpStatus.SERVICE_UNAVAILABLE:
      return 'SERVICE_UNAVAILABLE';
    default:
      return status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST';
  }
}
