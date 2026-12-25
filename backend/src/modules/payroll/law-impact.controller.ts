/**
 * Route (needs  Authorization: Bearer <token>):
 *
 *   GET /rule-packs/:packId/impact?from=YYYY-MM-DD
 *       what accepting this rule pack would have done to the last payroll paid
 *
 * The matching diff (`GET /rule-packs/:packId/diff`) is served by the rules
 * module, which owns the packs; this one needs payroll runs and the engine, so
 * it is served here (see LawImpactService).
 */
import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../identity/access/decorators.js';
import { AuthGuard } from '../identity/auth.guard.js';
import { RulePackDiffQueryDto } from '../rules/dto/rules.dto.js';
import { LawImpactService } from './law-impact.service.js';

@Controller()
export class LawImpactController {
  constructor(private readonly lawImpact: LawImpactService) {}

  // GET /rule-packs/:packId/impact?from=
  @UseGuards(AuthGuard)
  @RequirePermission('rules.view')
  @Get('rule-packs/:packId/impact')
  impactOfPack(
    @Param('packId', ParseUUIDPipe) packId: string,
    @Query() query: RulePackDiffQueryDto,
  ) {
    return this.lawImpact.impactOfPack(packId, query.from);
  }
}
