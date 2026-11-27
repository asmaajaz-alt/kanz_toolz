import { ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';

function hostWith(response: { status: jest.Mock; json: jest.Mock }): ArgumentsHost {
  return {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => ({ method: 'GET', url: '/api/v1/health' }),
    }),
  } as ArgumentsHost;
}

describe('AllExceptionsFilter', () => {
  it('maps validation errors to the error envelope', () => {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const filter = new AllExceptionsFilter();

    filter.catch(
      new HttpException(
        { message: ['phone must be a string'], error: 'Bad Request' },
        HttpStatus.BAD_REQUEST,
      ),
      hostWith({ status, json }),
    );

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'The supplied data is invalid',
        details: ['phone must be a string'],
      },
    });
  });

  it('hides unexpected error details', () => {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const filter = new AllExceptionsFilter();

    filter.catch(new Error('password hash leaked'), hostWith({ status, json }));

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
        details: null,
      },
    });
  });
});
