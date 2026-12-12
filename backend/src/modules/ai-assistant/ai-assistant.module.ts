import { Module } from '@nestjs/common';

import { PrismaModule } from '../../common/prisma/prisma.module';
import { AiProvidersModule } from '../ai-providers/ai-providers.module';
import { AiReportsModule } from '../ai-reports/ai-reports.module';
import { OmsModule } from '../oms/oms.module';
import { AiAssistantController } from './ai-assistant.controller';
import { AiAssistantService } from './ai-assistant.service';
import { AssistantKbService } from './assistant-kb.service';

@Module({
  imports: [PrismaModule, AiProvidersModule, AiReportsModule, OmsModule],
  controllers: [AiAssistantController],
  providers: [AssistantKbService, AiAssistantService],
})
export class AiAssistantModule {}
