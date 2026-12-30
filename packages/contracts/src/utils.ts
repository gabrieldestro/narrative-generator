import type { z } from 'zod';

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type CleanRecursive<T> = T extends readonly (infer U)[]
  ? CleanRecursive<U>[]
  : T extends Record<string, unknown>
    ? Simplify<
        {
          [K in keyof T as undefined extends T[K] ? never : K]: CleanRecursive<T[K]>;
        } & {
          [K in keyof T as undefined extends T[K] ? K : never]?: CleanRecursive<Exclude<T[K], undefined>>;
        }
      >
    : T;

/**
 * Infere o tipo de um schema Zod removendo `| undefined` redundante de propriedades opcionais,
 * garantindo compatibilidade total com `exactOptionalPropertyTypes: true` sem perder tipagem estrita.
 */
export type InferClean<T extends z.ZodType> = CleanRecursive<z.infer<T>>;
