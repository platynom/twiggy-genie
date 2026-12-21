/**
 * What: DomainError class and serializers for HTTP JSON and MCP tool errors.
 * Why: Ensures every error carries { error_code, message, next_step } for external LLMs.
 * Called by: All src/domain/*, src/app/api/*, src/mcp/server.ts.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';

export interface ErrorPayload {
  error_code: string;
  message: string;
  next_step: string;
}

export class DomainError extends Error {
  readonly errorCode: string;
  readonly nextStep: string;
  readonly httpStatus: number;

  constructor(
    errorCode: string,
    message: string,
    nextStep: string,
    httpStatus = 400,
  ) {
    super(message);
    this.name = 'DomainError';
    this.errorCode = errorCode;
    this.nextStep = nextStep;
    this.httpStatus = httpStatus;
  }
}

export function toToolError(err: unknown): ErrorPayload {
  if (err instanceof DomainError) {
    return {
      error_code: err.errorCode,
      message: err.message,
      next_step: err.nextStep,
    };
  }
  if (err instanceof z.ZodError) {
    return {
      error_code: 'VALIDATION_ERROR',
      message: err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
      next_step: 'Fix the invalid input fields and retry the request.',
    };
  }
  return {
    error_code: 'INTERNAL_ERROR',
    message: err instanceof Error ? err.message : 'Unexpected server error',
    next_step: 'Retry the request. If the issue persists, check server logs.',
  };
}

export function jsonError(err: unknown, fallbackStatus = 500): NextResponse {
  if (err instanceof DomainError) {
    return NextResponse.json(toToolError(err), { status: err.httpStatus });
  }
  if (err instanceof z.ZodError) {
    return NextResponse.json(toToolError(err), { status: 400 });
  }
  return NextResponse.json(toToolError(err), { status: fallbackStatus });
}
