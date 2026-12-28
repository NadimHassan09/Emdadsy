import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { CronLeaderService } from '../../common/cron/cron-leader.service';
import { RateApiService } from './rate-api.service';

/** D-161: every hour at minute 10, on one server only. While the switch is "by hand" nothing is read. */
@Injectable()
export class RateApiScheduler {
  private readonly logger = new Logger(RateApiScheduler.name);

  constructor(
    private readonly rateApi: RateApiService,
    private readonly cronLeader: CronLeaderService,
  ) {}

  @Cron('10 * * * *')
  async tick(): Promise<void> {
    try {
      await this.cronLeader.runExclusive('exchange-rate-check', 120, () => this.rateApi.scheduledCheck());
    } catch (err) {
      this.logger.error('The hourly exchange rate check failed', err);
    }
  }
}
