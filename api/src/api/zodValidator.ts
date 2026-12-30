import type { FastifySchemaCompiler } from 'fastify';
import { z } from 'zod';

interface FastifyValidationError extends Error {
  statusCode: number;
  code: string;
  validation: { instancePath: string; message: string }[];
}

function isZodSchema(schema: unknown): schema is z.ZodType {
  return typeof schema === 'object' && schema !== null && typeof (schema as z.ZodType).safeParse === 'function';
}

export const zodValidatorCompiler: FastifySchemaCompiler<z.ZodType> = ({ schema }) => {
  if (!isZodSchema(schema)) {
    return (data) => ({ value: data });
  }
  return (data) => {
    const result = schema.safeParse(data);
    if (result.success) {
      return { value: result.data };
    }
    const issues = result.error.issues.map((issue) => ({
      instancePath: '/' + issue.path.map(String).join('/'),
      message: issue.message,
    }));
    const summary = issues.map((i) => `${i.instancePath || '/'} ${i.message}`).join('; ');
    const err = new Error(summary || 'Validation failed') as FastifyValidationError;
    err.statusCode = 400;
    err.code = 'FST_ERR_VALIDATION';
    err.validation = issues;
    return { error: err };
  };
};
