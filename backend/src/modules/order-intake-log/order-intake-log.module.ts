import { Module } from '@nestjs/common';

import { OrderIntakeLogController } from './order-intake-log.controller';
import { OrderIntakeLogService } from './order-intake-log.service';

/** D-149: the order intake log (the writer is the middleware installed in main.ts). */
@Module({
  controllers: [OrderIntakeLogController],
  providers: [OrderIntakeLogService],
})
export class OrderIntakeLogModule {}
