import { Module } from '@nestjs/common';

import { AuditModule } from '../../common/audit/audit.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AnthropicAdapter } from './adapters/anthropic.adapter';
import { GeminiAdapter } from './adapters/gemini.adapter';
import { OpenAiCompatibleAdapter } from './adapters/openai-compatible.adapter';
import { AiProviderRegistryService } from './ai-provider-registry.service';
import { AiProviderSecretService } from './ai-provider-secret.service';
import { AiProvidersController } from './ai-providers.controller';
import { AiProvidersService } from './ai-providers.service';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [AiProvidersController],
  providers: [
    AiProviderSecretService,
    OpenAiCompatibleAdapter,
    GeminiAdapter,
    AnthropicAdapter,
    AiProviderRegistryService,
    AiProvidersService,
  ],
  exports: [AiProviderRegistryService, AiProvidersService, AiProviderSecretService],
})
export class AiProvidersModule {}
