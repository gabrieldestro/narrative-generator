import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ILogger } from '../../domain/ports.js';
import type { GameSettings, LlmRole, ModelProfile } from '../../domain/types.js';
import type { LlmCallLogger } from '../../infrastructure/logging/LlmCallLogger.js';
import type { LlmContentLogger } from '../../infrastructure/logging/LlmContentLogger.js';
import {
  resolveLlmConnection,
  type LlmConnectionConfig,
  type LlmConnectionOptions,
} from './LlmConnection.js';
import { LlmClient } from './LlmClient.js';
import { PromptJsonResolver, type IStructuredResolver } from './StructuredResolver.js';

export const DEFAULT_ROLE_TEMPERATURES: Record<LlmRole, number> = {
  structured: 0.1,
  reasoning: 0.3,
  creative: 0.75,
};

export type RoleModelResolver = (opts: LlmConnectionOptions) => BaseChatModel;

export interface ResolvedRoleModel {
  role: LlmRole;
  model: BaseChatModel;
  config: LlmConnectionConfig;
}

/**
 * Roteador multi-modelo por papel (`structured`, `reasoning`, `creative`).
 * Apoia-se no `LlmModelPool` (ou factory injetada em testes) para reusar
 * instâncias quando dois papéis apontam para a mesma conexão e aplicar
 * temperaturas calibradas por papel mantendo 100% de retrocompatibilidade.
 */
export class LlmRouter {
  constructor(private readonly resolveModel: RoleModelResolver) {}

  resolveConfig(role: LlmRole, settings?: Partial<GameSettings>): LlmConnectionConfig {
    const profile: ModelProfile | undefined = settings?.modelProfiles?.[role];
    const merged: LlmConnectionOptions = {
      apiUrl: profile?.apiUrl || settings?.apiUrl,
      model: profile?.model || settings?.model,
      apiToken: profile?.apiToken || settings?.apiToken,
      temperature: profile?.temperature ?? DEFAULT_ROLE_TEMPERATURES[role],
    };
    return resolveLlmConnection(merged);
  }

  getForRole(role: LlmRole, settings?: Partial<GameSettings>): ResolvedRoleModel {
    const config = this.resolveConfig(role, settings);
    const model = this.resolveModel(config);
    return { role, model, config };
  }

  createClient(
    role: LlmRole,
    settings?: Partial<GameSettings>,
    callLogger?: LlmCallLogger,
    logger?: ILogger,
    contentLogger?: LlmContentLogger,
  ): LlmClient {
    const resolved = this.getForRole(role, settings);
    return new LlmClient(resolved.model, callLogger, logger, contentLogger, {
      role,
      model: resolved.config.model,
    });
  }

  createResolver(
    role: LlmRole,
    settings?: Partial<GameSettings>,
    callLogger?: LlmCallLogger,
    logger?: ILogger,
    contentLogger?: LlmContentLogger,
  ): IStructuredResolver {
    const resolved = this.getForRole(role, settings);
    return new PromptJsonResolver(resolved.model, callLogger, logger, settings, contentLogger, {
      role,
      model: resolved.config.model,
      apiUrl: resolved.config.apiUrl,
    });
  }
}
