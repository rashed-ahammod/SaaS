/**
 * Routes (all need  Authorization: Bearer <token>; writes need Idempotency-Key):
 *
 *   GET  /audit-log?entity=&entityId=&action=&actorUserId=&from=&to=&page=&pageSize=
 *   GET  /integrations/outbox?status=dead              failed outgoing events (default: dead)
 *   POST /integrations/outbox/:eventId/replay          send a dead event again
 *   GET  /tenant/modules                               which modules this company shows
 *   PUT  /tenant/modules                               choose them (Admin)
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  AnyAuthenticated,
  RequirePermission,
} from '../identity/access/decorators.js';
import { AuthGuard } from '../identity/auth.guard.js';
import {
  AuditLogQueryDto,
  OutboxQueryDto,
  SetModulesDto,
} from './dto/system.dto.js';
import { SystemService } from './system.service.js';

@Controller()
export class SystemController {
  constructor(private readonly systemService: SystemService) {}

  // GET /audit-log
  @UseGuards(AuthGuard)
  @RequirePermission('audit.view', 'audit.view_finance')
  @Get('audit-log')
  auditLog(@Query() query: AuditLogQueryDto) {
    return this.systemService.auditLog(query);
  }

  // GET /integrations/outbox
  @UseGuards(AuthGuard)
  @RequirePermission('integrations.manage')
  @Get('integrations/outbox')
  outboxEvents(@Query() query: OutboxQueryDto) {
    return this.systemService.outboxEvents(query);
  }

  // GET /tenant/modules  (any signed-in user: the menus are built from it)
  @UseGuards(AuthGuard)
  @AnyAuthenticated()
  @Get('tenant/modules')
  modules() {
    return this.systemService.modules();
  }

  // PUT /tenant/modules
  @UseGuards(AuthGuard)
  @RequirePermission('modules.manage')
  @Put('tenant/modules')
  setModules(@Body() dto: SetModulesDto) {
    return this.systemService.setModules(dto.modules);
  }

  // POST /integrations/outbox/:eventId/replay
  @UseGuards(AuthGuard)
  @RequirePermission('integrations.manage')
  @Post('integrations/outbox/:eventId/replay')
  @HttpCode(200)
  replayOutboxEvent(@Param('eventId', ParseUUIDPipe) eventId: string) {
    return this.systemService.replayOutboxEvent(eventId);
  }
}
