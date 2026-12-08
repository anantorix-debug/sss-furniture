import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { ReportsService } from './reports.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPERADMIN)
@ApiTags('Reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private service: ReportsService) {}

  // The Reports dashboard (plain-language KPIs, trend, who owes / who we
  // owe, best sellers, production) - see reports-overview.ts.
  @Get('overview')
  overview(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.overview({ from, to });
  }

  // Money In & Out tab: in/out by payment mode, and everyone still to collect from / to pay.
  @Get('money')
  money(@Query('from') from?: string, @Query('to') to?: string, @Query('mode') mode?: string) {
    return this.service.money({ from, to, mode });
  }

  @Get('money-pdf')
  async moneyPdf(
    @Res() res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('mode') mode?: string,
    @Query('periodLabel') periodLabel?: string,
  ) {
    const pdf = await this.service.moneyPdf({ from, to, mode, periodLabel });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="money-in-out-${from || 'all'}-to-${to || 'now'}.pdf"`);
    res.end(pdf);
  }

  // key = the row key from /reports/money (C|name, S|shopId, SU|supplierId, W|workerId).
  @Get('statement-pdf')
  async statementPdf(@Res() res: Response, @Query('key') key: string) {
    const { pdf, name } = await this.service.statementPdf(key ?? '');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Statement - ${name.replace(/[^\w .-]/g, '')}.pdf"`);
    res.end(pdf);
  }

  // The same report as a PDF for the chosen period.
  @Get('overview-pdf')
  async overviewPdf(
    @Res() res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('periodLabel') periodLabel?: string,
  ) {
    const pdf = await this.service.overviewPdf({ from, to, periodLabel });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="business-report-${from || 'all'}-to-${to || 'now'}.pdf"`);
    res.end(pdf);
  }

  @Get('sales')
  sales(@Query('from') from?: string, @Query('to') to?: string, @Query('channel') channel?: 'CUSTOMER' | 'PARTY' | 'ALL') {
    return this.service.salesReport({ from, to, channel });
  }

  @Get('sales/export')
  async salesExport(
    @Res() res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('channel') channel?: 'CUSTOMER' | 'PARTY' | 'ALL',
  ) {
    const { rows } = await this.service.salesReport({ from, to, channel });
    const csv = this.service.toCsv(rows);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="sales-report.csv"`);
    res.send(csv);
  }

  @Get('profit-loss')
  profitAndLoss(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.profitAndLoss({ from, to });
  }
}
