import { Controller, Get, Header, Param, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';

import { AuthGroup } from '../../common/auth/auth-groups';
import { InternalAdminGuard } from '../../common/auth/internal-admin.guard';
import { Roles } from '../../common/auth/roles.decorator';
import { RolesGuard } from '../../common/auth/roles.guard';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import { ListOrderIntakeLogsQueryDto } from './dto/list-order-intake-logs-query.dto';
import { OrderIntakeLogService } from './order-intake-log.service';

/**
 * D-149: the order intake log (every attempt to create an OMS order, with all the data received).
 * It holds personal data, so only super_admin and wh_manager can read it.
 */
@Controller('order-intake-logs')
@UseGuards(RolesGuard, InternalAdminGuard)
@Roles(AuthGroup.ADMIN)
export class OrderIntakeLogController {
  constructor(private readonly logs: OrderIntakeLogService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Query() query: ListOrderIntakeLogsQueryDto) {
    return this.logs.list(query);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  detail(@Param('id', ParseUuidLoosePipe) id: string) {
    return this.logs.detail(id);
  }

  @Get(':id/file')
  @Header('Cache-Control', 'no-store')
  async file(@Param('id', ParseUuidLoosePipe) id: string, @Res() res: Response) {
    const f = await this.logs.file(id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(f.name)}"`);
    res.send(f.content);
  }
}
