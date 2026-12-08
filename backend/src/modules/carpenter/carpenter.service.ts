import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WorkerType } from '@prisma/client';
import { ModelNoService } from '../model-no/model-no.service';
import { modelNoKey } from '../../common/utils/model-no.util';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { AuditService } from '../audit/audit.service';
import { PdfService } from '../pdf/pdf.service';
import { escapeHtml, REPORT_PDF_STYLES, renderReportHeader, renderGeneratedFooter } from '../../common/utils/pdf-report.util';
import { NotificationsService } from '../notifications/notifications.service';
import { WorkerKycService } from './worker-kyc.service';
import { CreateCarpenterDto } from './dto/create-carpenter.dto';
import { UpdateCarpenterDto } from './dto/update-carpenter.dto';
import { CreateWorkItemDto } from './dto/create-work-item.dto';
import { UpdateWorkItemDto } from './dto/update-work-item.dto';
import { CreateHistoricalWorkItemDto } from './dto/create-historical-work-item.dto';
import { CreateCarpenterPaymentDto } from './dto/create-carpenter-payment.dto';
import { UpdateCarpenterPaymentDto } from './dto/update-carpenter-payment.dto';
import { CreateProductionTeamDto } from './dto/create-production-team.dto';
import { UpdateProductionTeamDto } from './dto/update-production-team.dto';
import { Role } from '../../common/enums/role.enum';
import { paginate, toSkipTake } from '../../common/utils/pagination.util';

const HIDE_FINANCIALS_FOR: Role[] = [Role.CARPENTER, Role.CARVER, Role.POLISHER];

// Fixed sequential pipeline - every production run goes Carpenter -> Carving
// -> Polish unless Admin explicitly overrides (see updateWorkStatus's
// `skipRemainingStages`). Matches ProductionStageType's own fixed order.
const STAGE_ORDER = ['CARPENTER', 'CARVING', 'POLISH'] as const;
type Stage = (typeof STAGE_ORDER)[number];

const ROLE_FOR_STAGE: Record<Stage, Role> = {
  CARPENTER: Role.CARPENTER,
  CARVING: Role.CARVER,
  POLISH: Role.POLISHER,
};

// Same stage->team mapping as ROLE_FOR_STAGE, but against Carpenter.workerType
// (the payee record) rather than User.role - Historical Entry picks an
// existing worker record per stage/line, not a login.
const WORKER_TYPE_FOR_STAGE: Record<Stage, WorkerType> = {
  CARPENTER: WorkerType.CARPENTER,
  CARVING: WorkerType.CARVER,
  POLISH: WorkerType.POLISHER,
};

function stripWorkItemMoney<T extends { price: any; extra: any; total: any; stockMovements?: { unitCost: any }[] }>(
  w: T,
  hide: boolean,
) {
  if (!hide) return w;
  const { price, extra, total, stockMovements, ...rest } = w as any;
  return {
    ...rest,
    stockMovements: stockMovements?.map(({ unitCost, ...m }: any) => m),
  };
}

@Injectable()
export class CarpenterService {
  constructor(
    private prisma: PrismaService,
    private whatsapp: WhatsappService,
    private audit: AuditService,
    private notifications: NotificationsService,
    private pdf: PdfService,
    private modelNos: ModelNoService,
    private kyc: WorkerKycService,
  ) {}

  // --- Carpenters ------------------------------------------------------

  // Opt-in pagination - see the identical note on CustomerOrdersService.findAll.
  async findAllCarpenters(params: { workerType?: string; includeInactive?: boolean; viewerRole?: Role; page?: number; limit?: number } = {}) {
    const hide = params.viewerRole ? HIDE_FINANCIALS_FOR.includes(params.viewerRole) : false;
    const paginated = params.page != null;
    const page = params.page ?? 1;
    const limit = params.limit ?? 20;
    // Deactivated workers are hidden by default - same idea as isActive on
    // User/ProductionTeam elsewhere. Pass includeInactive to see them (e.g.
    // an "Inactive" filter), otherwise the active worker list stays clean.
    const where = { workerType: params.workerType as any, ...(params.includeInactive ? {} : { isActive: true }) };
    const [carpenters, total] = await Promise.all([
      this.prisma.carpenter.findMany({
        where,
        include: {
          workItems: true,
          payments: true,
          user: { select: { id: true, name: true, role: true } },
          team: { select: { id: true, name: true } },
        },
        orderBy: { name: 'asc' },
        ...(paginated ? toSkipTake(page, limit) : {}),
      }),
      paginated ? this.prisma.carpenter.count({ where }) : Promise.resolve(0),
    ]);
    const mapped = carpenters.map((c) => {
      const totalWorkValue = c.workItems.reduce((sum, w) => sum + Number(w.total), 0);
      const { totalPaid, totalAdvance, totalDeduction, balance } = this.paymentSummary(c.payments, totalWorkValue);
      return {
        id: c.id,
        name: c.name,
        phone: c.phone,
        workerType: c.workerType,
        isActive: c.isActive,
        workItemCount: c.workItems.length,
        user: c.user,
        team: c.team,
        ...(hide ? {} : { totalWorkValue, totalPaid, totalAdvance, totalDeduction, balance }),
      };
    });
    return paginated ? paginate(mapped, total, page, limit) : mapped;
  }

  async findOneCarpenter(id: string, viewerRole?: Role) {
    const hide = viewerRole ? HIDE_FINANCIALS_FOR.includes(viewerRole) : false;
    const carpenter = await this.prisma.carpenter.findUnique({
      where: { id },
      include: {
        workItems: { orderBy: { workDate: 'desc' } },
        payments: { orderBy: { date: 'desc' } },
        team: { select: { id: true, name: true } },
      },
    });
    if (!carpenter) throw new NotFoundException('Carpenter not found');

    const totalWorkValue = carpenter.workItems.reduce((sum, w) => sum + Number(w.total), 0);

    if (hide) {
      const { payments, workItems, ...rest } = carpenter;
      return { ...rest, workItems: workItems.map((w) => stripWorkItemMoney(w, true)) };
    }
    const summary = this.paymentSummary(carpenter.payments, totalWorkValue);
    return { ...carpenter, totalWorkValue, ...summary };
  }

  // One consistent accounting model for a worker's money. Every payment type
  // except DEDUCTION is cash actually paid out - an ADVANCE is cash paid ahead
  // of earnings, so it's counted once inside totalPaid and never subtracted a
  // second time. A DEDUCTION reduces what's still owed without any cash moving.
  // Balance = earned - cash paid - deductions.
  private paymentSummary(payments: { amount: any; paymentType?: string | null }[], totalWorkValue: number) {
    let totalPaid = 0;
    let totalAdvance = 0;
    let totalDeduction = 0;
    for (const p of payments) {
      const amount = Number(p.amount);
      if (p.paymentType === 'DEDUCTION') {
        totalDeduction += amount;
        continue;
      }
      totalPaid += amount;
      if (p.paymentType === 'ADVANCE') totalAdvance += amount;
    }
    return { totalPaid, totalAdvance, totalDeduction, balance: totalWorkValue - totalPaid - totalDeduction };
  }

  // Worker statements. kind: WORK (work statement), SALARY (earnings +
  // payments ledger), VOUCHER (payments only), COMBINED (work + ledger).
  // dateFrom/dateTo narrow the rows shown; the summary totals are always
  // the worker's full lifetime position so a filtered print never shows a
  // misleading balance.
  async generateWorkerPdf(
    carpenterId: string,
    kind: 'WORK' | 'SALARY' | 'VOUCHER' | 'COMBINED',
    range: { dateFrom?: string; dateTo?: string } = {},
  ): Promise<{ buffer: Buffer; filename: string }> {
    const worker = await this.prisma.carpenter.findUnique({
      where: { id: carpenterId },
      include: {
        workItems: { orderBy: { workDate: 'asc' } },
        payments: { orderBy: { date: 'asc' } },
      },
    });
    if (!worker) throw new NotFoundException('Carpenter not found');

    const from = range.dateFrom ? new Date(range.dateFrom) : null;
    const to = range.dateTo ? new Date(range.dateTo) : null;
    if (to) to.setHours(23, 59, 59, 999);
    const inRange = (d: Date) => (!from || d >= from) && (!to || d <= to);

    const money = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const fmt = (d: Date) => d.toLocaleDateString('en-IN');
    const totalWorkValue = worker.workItems.reduce((s, w) => s + Number(w.total), 0);
    const summary = this.paymentSummary(worker.payments, totalWorkValue);
    const workRows = worker.workItems.filter((w) => inRange(w.workDate));
    const payRows = worker.payments.filter((p) => inRange(p.date));

    const workTable = () => `
      <h3 style="font-size:13px;margin:18px 0 8px">Work Done</h3>
      <table>
        <thead><tr><th>Date</th><th>Stage</th><th>Model No</th><th>Product</th><th>Size</th><th style="text-align:right">Qty</th><th style="text-align:right">Price</th><th style="text-align:right">Extra</th><th style="text-align:right">Total</th><th>Status</th></tr></thead>
        <tbody>
          ${workRows
            .map(
              (w) => `<tr>
            <td>${fmt(w.workDate)}</td><td>${escapeHtml(w.stage)}</td><td>${escapeHtml(w.modelNo ?? '-')}</td>
            <td>${escapeHtml(w.productName)}</td><td>${escapeHtml([w.size, w.sizeUnit].filter(Boolean).join(' ') || '-')}</td>
            <td style="text-align:right">${w.quantity}</td><td style="text-align:right">${money(Number(w.price))}</td>
            <td style="text-align:right">${money(Number(w.extra))}</td><td style="text-align:right">${money(Number(w.total))}</td>
            <td>${escapeHtml(w.status)}</td></tr>`,
            )
            .join('') || '<tr><td colspan="10" style="text-align:center;color:#9ca3af;padding:14px">No work in this range</td></tr>'}
          <tr style="font-weight:bold"><td colspan="8" style="text-align:right">Total earned in range</td>
            <td style="text-align:right">${money(workRows.reduce((s, w) => s + Number(w.total), 0))}</td><td></td></tr>
        </tbody>
      </table>`;

    const payTable = (title: string) => `
      <h3 style="font-size:13px;margin:18px 0 8px">${title}</h3>
      <table>
        <thead><tr><th>Date</th><th>Voucher No.</th><th>Type</th><th>Mode</th><th>Remarks</th><th style="text-align:right">Amount</th></tr></thead>
        <tbody>
          ${payRows
            .map(
              (p) => `<tr>
            <td>${fmt(p.date)}</td><td>${escapeHtml(p.reference ?? '-')}</td><td>${escapeHtml(p.paymentType ?? 'SALARY')}</td>
            <td>${escapeHtml(p.mode ?? '-')}</td><td>${escapeHtml(p.note ?? '-')}</td>
            <td style="text-align:right">${money(Number(p.amount))}</td></tr>`,
            )
            .join('') || '<tr><td colspan="6" style="text-align:center;color:#9ca3af;padding:14px">No payments in this range</td></tr>'}
          <tr style="font-weight:bold"><td colspan="5" style="text-align:right">Total paid in range</td>
            <td style="text-align:right">${money(payRows.reduce((s, p) => s + Number(p.amount), 0))}</td></tr>
        </tbody>
      </table>`;

    const summaryBlock = `
      <div class="summary">
        <div><div class="label">Total Work Value</div><div class="value">${money(totalWorkValue)}</div></div>
        <div><div class="label">Total Paid</div><div class="value" style="color:#15803d">${money(summary.totalPaid)}</div></div>
        <div><div class="label">Deductions</div><div class="value">${money(summary.totalDeduction)}</div></div>
        <div><div class="label">Balance Payable</div><div class="value" style="color:#b91c1c">${money(summary.balance)}</div></div>
      </div>`;

    const titles: Record<typeof kind, string> = {
      WORK: 'Work Statement',
      SALARY: 'Salary Ledger',
      VOUCHER: 'Payment Voucher',
      COMBINED: 'Combined Worker Statement',
    };
    const body =
      kind === 'WORK'
        ? workTable()
        : kind === 'VOUCHER'
          ? payTable('Payments')
          : kind === 'SALARY'
            ? `${workTable()}${payTable('Payments')}`
            : `${workTable()}${payTable('Payments')}`;

    const rangeText = [from ? `From ${fmt(from)}` : null, to ? `To ${fmt(to)}` : null].filter(Boolean).join(' · ') || 'All dates';
    const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8" /><style>${REPORT_PDF_STYLES}</style></head>
<body>
  ${renderReportHeader(titles[kind])}
  <div class="body">
    <p style="margin:0 0 4px;font-size:13px"><strong>${escapeHtml(worker.name)}</strong> · ${escapeHtml(worker.workerType)}${worker.phone ? ` · ${escapeHtml(worker.phone)}` : ''}</p>
    <p style="margin:0 0 14px;color:#6b7280;font-size:12px">Worker ID: ${escapeHtml(worker.id)} · ${escapeHtml(rangeText)}</p>
    ${summaryBlock}
    ${body}
    ${renderGeneratedFooter(workRows.length + payRows.length, 'row')}
  </div>
</body></html>`;

    const buffer = await this.pdf.renderHtmlToPdf(html, { pageNumbers: true });
    const stamp = new Date().toISOString().slice(0, 10);
    const slug = worker.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    return { buffer, filename: `${slug}-${kind.toLowerCase()}-${stamp}.pdf` };
  }

  // A team is scoped to one category (Carpenter/Carving/Polish) - refuse a
  // mismatch (e.g. a Carpenter worker pointed at a Polish team) rather than
  // silently accepting data that would make auto-assignment/notifications
  // nonsensical.
  private async assertTeamMatchesWorkerType(teamId: string, workerType: string) {
    const team = await this.prisma.productionTeam.findUnique({ where: { id: teamId } });
    if (!team) throw new NotFoundException('Team not found');
    if (team.workerType !== workerType) {
      throw new ConflictException(`"${team.name}" is a ${team.workerType} team and can't be assigned to a ${workerType} worker`);
    }
  }

  async createCarpenter(dto: CreateCarpenterDto) {
    const existing = await this.prisma.carpenter.findUnique({ where: { name: dto.name } });
    if (existing) throw new ConflictException('A carpenter with this name already exists');
    if (dto.userId) await this.assertLoginNotLinked(dto.userId);
    if (dto.teamId) await this.assertTeamMatchesWorkerType(dto.teamId, dto.workerType ?? 'CARPENTER');
    return this.prisma.carpenter.create({ data: dto });
  }

  async updateCarpenter(id: string, dto: UpdateCarpenterDto) {
    const existing = await this.findOneCarpenter(id);
    if (dto.userId) await this.assertLoginNotLinked(dto.userId, id);
    if (dto.teamId) await this.assertTeamMatchesWorkerType(dto.teamId, dto.workerType ?? existing.workerType);
    return this.prisma.carpenter.update({ where: { id }, data: dto });
  }

  private async assertLoginNotLinked(userId: string, excludeCarpenterId?: string) {
    const existing = await this.prisma.carpenter.findUnique({ where: { userId } });
    if (existing && existing.id !== excludeCarpenterId) {
      throw new ConflictException(`This login is already linked to worker "${existing.name}"`);
    }
  }

  // Resolves the current login to their own payee record, if linked - "My
  // Work" uses this to find which CarpenterWorkItem rows are theirs.
  async findMyCarpenter(userId: string) {
    return this.prisma.carpenter.findUnique({ where: { userId } });
  }

  async removeCarpenter(id: string, userId?: string, force = false, viewerRole?: Role) {
    const carpenter = await this.findOneCarpenter(id);
    // Same defensive check as SuppliersService.remove: don't rely on the
    // schema's onDelete behavior alone (MySQL FK constraints aren't
    // guaranteed to have actually been created by every `prisma db push`
    // in this project's history) - block deletion when there's real
    // history instead of risking an orphaned or unexpectedly-cascaded row.
    const [workItemCount, paymentCount] = await Promise.all([
      this.prisma.carpenterWorkItem.count({ where: { carpenterId: id } }),
      this.prisma.carpenterPayment.count({ where: { carpenterId: id } }),
    ]);
    const hasHistory = workItemCount > 0 || paymentCount > 0;

    if (hasHistory && !(force && viewerRole === Role.SUPERADMIN)) {
      if (force) throw new ForbiddenException('Only Super Admin can force this delete through');
      throw new ConflictException(
        'This worker has work items or payment history and cannot be deleted. Remove those first if you really need to delete the worker.',
      );
    }

    if (hasHistory) {
      // Force path (SUPERADMIN only). Work items keep their own production/
      // material-usage history intact - carpenterId is nullable, so they
      // just lose the "who did it" link rather than being deleted. Payments
      // are a real wage-payment ledger with a required carpenterId
      // (onDelete: Cascade) - there's no way to keep those and still delete
      // the worker, so force here does genuinely erase that payment
      // history, not just a reference to it. Audited with the exact counts
      // either way.
      await this.prisma.$transaction([
        this.prisma.carpenterWorkItem.updateMany({ where: { carpenterId: id }, data: { carpenterId: null } }),
        this.prisma.carpenterPayment.deleteMany({ where: { carpenterId: id } }),
      ]);
      if (userId) {
        await this.audit.log({
          userId,
          action: 'FORCE_DELETE_CARPENTER',
          targetType: 'Carpenter',
          targetId: id,
          metadata: { name: carpenter.name, workItemCount, paymentCount },
        });
      }
    }

    await this.kyc.purge(id);
    await this.prisma.carpenter.delete({ where: { id } });
    return { success: true };
  }

  // --- Production Teams ---------------------------------------------------
  // Named worker groupings within one category (e.g. two independent
  // Carpenter crews), each optionally with its own WhatsApp group - see the
  // schema note on ProductionTeam. A shop that never sets these up keeps
  // working exactly as before (every worker pooled by workerType alone).

  async findAllTeams(params: { workerType?: string } = {}) {
    return this.prisma.productionTeam.findMany({
      where: { workerType: params.workerType as any },
      include: {
        workers: { select: { id: true, name: true } },
        headUser: { select: { id: true, name: true, role: true } },
      },
      orderBy: [{ workerType: 'asc' }, { name: 'asc' }],
    });
  }

  async findOneTeam(id: string) {
    const team = await this.prisma.productionTeam.findUnique({
      where: { id },
      include: {
        workers: { select: { id: true, name: true, phone: true } },
        headUser: { select: { id: true, name: true, role: true } },
      },
    });
    if (!team) throw new NotFoundException('Team not found');
    return team;
  }

  async createTeam(dto: CreateProductionTeamDto) {
    const existing = await this.prisma.productionTeam.findFirst({ where: { name: dto.name, workerType: dto.workerType } });
    if (existing) throw new ConflictException(`A ${dto.workerType} team named "${dto.name}" already exists`);
    return this.prisma.productionTeam.create({
      data: dto,
      include: { headUser: { select: { id: true, name: true, role: true } } },
    });
  }

  async updateTeam(id: string, dto: UpdateProductionTeamDto) {
    const existing = await this.findOneTeam(id);
    if (dto.name || dto.workerType) {
      const clash = await this.prisma.productionTeam.findFirst({
        where: { name: dto.name ?? existing.name, workerType: dto.workerType ?? existing.workerType, NOT: { id } },
      });
      if (clash) throw new ConflictException(`A ${dto.workerType ?? existing.workerType} team named "${dto.name ?? existing.name}" already exists`);
    }
    return this.prisma.productionTeam.update({
      where: { id },
      data: dto,
      include: { headUser: { select: { id: true, name: true, role: true } } },
    });
  }

  async removeTeam(id: string) {
    await this.findOneTeam(id);
    // Workers keep existing (teamId just goes back to null via onDelete:
    // SetNull) - deleting a team is a reorganization, not a reason to
    // orphan or block on its members.
    await this.prisma.productionTeam.delete({ where: { id } });
    return { success: true };
  }

  // --- Work items --------------------------------------------------------

  // Opt-in pagination - see the identical note on CustomerOrdersService.findAll.
  // `status` was previously accepted by no one - the frontend Production
  // page was already filtering by it in the query string with no effect
  // server-side, silently returning every status. Fixed here.
  async findAllWorkItems(params: {
    carpenterId?: string;
    workerType?: string;
    status?: string;
    stage?: string;
    source?: string;
    batchId?: string;
    sourceCustomerOrderId?: string;
    sourcePartyOrderItemId?: string;
    // Unset = every existing caller's behavior is unchanged (both LIVE and
    // HISTORICAL, as before entryType existed) - lets Reports/Production
    // Control opt into filtering to just one kind without affecting
    // anything else that already calls this.
    entryType?: 'LIVE' | 'HISTORICAL';
    viewerRole?: Role;
    page?: number;
    limit?: number;
  }) {
    const hide = params.viewerRole ? HIDE_FINANCIALS_FOR.includes(params.viewerRole) : false;
    const paginated = params.page != null;
    const page = params.page ?? 1;
    const limit = params.limit ?? 20;
    const where = {
      carpenterId: params.carpenterId,
      status: params.status as any,
      stage: params.stage as any,
      source: params.source as any,
      batchId: params.batchId,
      sourceCustomerOrderId: params.sourceCustomerOrderId,
      sourcePartyOrderItemId: params.sourcePartyOrderItemId,
      entryType: params.entryType as any,
      carpenter: params.workerType ? { workerType: params.workerType as any } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.carpenterWorkItem.findMany({
        where,
        include: {
          carpenter: { select: { id: true, name: true, phone: true, workerType: true } },
          createdBy: { select: { name: true } },
          stockMovements: { include: { rawMaterial: { select: { id: true, name: true, unit: true } } } },
          // The Model reference photo picked on the order line this work
          // item came from - surfaced here (flattened, not the raw nested
          // relation) so My Work can show the worker exactly what to build
          // without them needing order access.
          sourceCustomerOrderItem: { select: { referenceImage: true } },
          sourcePartyOrderItem: { select: { referenceImage: true } },
        },
        orderBy: { workDate: 'desc' },
        ...(paginated ? toSkipTake(page, limit) : {}),
      }),
      paginated ? this.prisma.carpenterWorkItem.count({ where }) : Promise.resolve(0),
    ]);
    const mapped = items.map((w) => {
      const { sourceCustomerOrderItem, sourcePartyOrderItem, ...rest } = w as typeof w & {
        sourceCustomerOrderItem?: { referenceImage: unknown } | null;
        sourcePartyOrderItem?: { referenceImage: unknown } | null;
      };
      return stripWorkItemMoney(
        { ...rest, referenceImage: sourceCustomerOrderItem?.referenceImage ?? sourcePartyOrderItem?.referenceImage ?? null },
        hide,
      );
    });
    return paginated ? paginate(mapped, total, page, limit) : mapped;
  }

  // Creates exactly one CarpenterWorkItem row and logs its audit entry -
  // does NOT send any notification, so callers that need to create several
  // rows for one assignment action (see assignSourceProduction's quantity>1
  // split) can create them all first and notify once at the end instead of
  // once per row.
  /** Deactivated workers keep their history but can't get new work or payments. */
  private async assertWorkerActive(carpenterId: string | null | undefined) {
    if (!carpenterId) return;
    const c = await this.prisma.carpenter.findUnique({ where: { id: carpenterId }, select: { name: true, isActive: true } });
    if (c && !c.isActive) throw new BadRequestException(`${c.name} is deactivated. Activate them first (Production > workers) to add work or payments.`);
  }

  private async createWorkItemRow(
    dto: CreateWorkItemDto,
    userId: string,
    viewerRole?: Role,
    sourceInfo?: {
      source?: 'CUSTOMER_ORDER' | 'PARTY_ORDER';
      sourceCustomerOrderId?: string;
      sourceCustomerOrderItemId?: string;
      sourcePartyOrderItemId?: string;
      assignedById?: string;
    },
  ) {
    await this.assertWorkerActive(dto.carpenterId);
    // Matches the reference workflow: "Carpenter Can Add & Update Own Cot
    // Work" but "Carpenter Cannot Edit Labour Price - Co-Admin Enters
    // Labour Price at Week End". A Carpenter/Polisher creating their own
    // entry gets price/total forced to 0 no matter what they send; only
    // Admin (or above) may set a price directly at creation time.
    const isWorkerSelfEntry = viewerRole === Role.CARPENTER || viewerRole === Role.CARVER || viewerRole === Role.POLISHER;
    const price = isWorkerSelfEntry ? 0 : (dto.price ?? 0);
    const extra = isWorkerSelfEntry ? 0 : (dto.extra ?? 0);
    const quantity = dto.quantity ?? 1;
    // total is never taken from the client - always (price + extra) *
    // quantity, matching the reference sheet's PRICE / EXTRA+ / NO / TOTAL
    // columns, so it can never be typed wrong or left inconsistent.
    const total = (price + extra) * quantity;

    // Stage-skip guard (spec: "do not allow stages to be incorrectly
    // skipped unless Super Admin/Admin has permission to override"). A
    // fresh manual entry may only start at CARPENTER unless the caller is
    // Admin+ - the normal CARVING/POLISH rows are created by the automatic
    // handoff in updateWorkStatus, never typed in directly by a worker.
    const stage = (dto.stage as unknown as Stage) ?? 'CARPENTER';
    if (stage !== 'CARPENTER' && viewerRole !== Role.SUPERADMIN && viewerRole !== Role.ADMIN) {
      throw new ForbiddenException('Only Super Admin/Admin can start a production run directly at Carving or Polish.');
    }
    if (stage === 'POLISH' && !dto.color?.trim()) {
      throw new BadRequestException('Colour is required when assigning production at the Polish stage.');
    }

    // The Model No is a number and belongs to ONE product in the central
    // inventory: when that product exists this entry is linked to it (so
    // Work List, orders and stock all point at the same product). A
    // Model No nobody has used yet is just stored - typing one here never
    // creates a product or touches stock.
    const link = await this.modelNos.forWorkItem(dto.modelNo, dto.productId);

    const workItem = await this.prisma.carpenterWorkItem.create({
      data: {
        carpenterId: dto.carpenterId,
        stage: dto.stage,
        workDate: new Date(dto.workDate),
        modelNo: link.modelNo,
        productName: dto.productName,
        category: dto.category,
        size: dto.size,
        sizeUnit: dto.sizeUnit,
        price,
        extra,
        quantity,
        total,
        productId: link.productId ?? undefined,
        notes: dto.notes,
        color: dto.color?.trim() || undefined,
        batchId: randomUUID(),
        assignedById: sourceInfo?.assignedById ?? (isWorkerSelfEntry ? undefined : userId),
        source: sourceInfo?.source,
        sourceCustomerOrderId: sourceInfo?.sourceCustomerOrderId,
        sourceCustomerOrderItemId: sourceInfo?.sourceCustomerOrderItemId,
        sourcePartyOrderItemId: sourceInfo?.sourcePartyOrderItemId,
        createdById: userId,
      },
      include: { carpenter: { include: { team: true } } },
    });

    await this.audit.log({
      userId,
      action: 'WORK_ITEM_CREATED',
      targetType: 'CarpenterWorkItem',
      targetId: workItem.id,
      metadata: { productName: workItem.productName, carpenterName: workItem.carpenter?.name },
    });

    return workItem;
  }

  async createWorkItem(
    dto: CreateWorkItemDto,
    userId: string,
    viewerRole?: Role,
    sourceInfo?: {
      source?: 'CUSTOMER_ORDER' | 'PARTY_ORDER';
      sourceCustomerOrderId?: string;
      sourceCustomerOrderItemId?: string;
      sourcePartyOrderItemId?: string;
      assignedById?: string;
    },
  ) {
    if (dto.directRecord) {
      return this.recordDirectWorkItem(dto, userId, viewerRole);
    }
    const workItem = await this.createWorkItemRow(dto, userId, viewerRole, sourceInfo);
    const whatsapp = await this.finalizeAssignment(workItem, dto.notifyWhatsapp);
    return { ...workItem, whatsapp };
  }

  // Phase 1 unified production list (read-only). One logical row per
  // production run: work items that share the same source order line and
  // batchId are one run across the Carpenter -> Carving -> Polish stages.
  // Identity comes from sourceCustomerOrderItemId / sourcePartyOrderItemId /
  // batchId - never from Model No, which two different orders can share.
  // Stock production rows have no source order line, so each stock run is
  // keyed by its batchId.
  async listProductionItems(params: { viewerRole?: Role; viewerUserId?: string; view?: 'COMPLETED' | 'DELIVERED' }) {
    const isEmployee = params.viewerRole === Role.CARPENTER || params.viewerRole === Role.CARVER || params.viewerRole === Role.POLISHER;
    const rows = await this.prisma.carpenterWorkItem.findMany({
      include: {
        carpenter: { select: { id: true, name: true, userId: true } },
        sourceCustomerOrderItem: {
          select: {
            id: true,
            size: true,
            sizeUnit: true,
            product: { select: { modelNo: true } },
            order: { select: { id: true, orderId: true, customerName: true, orderDate: true, deliveryStatus: true, actualDeliveryDate: true, cotTrack: true } },
          },
        },
        sourcePartyOrderItem: {
          select: {
            id: true,
            modelNo: true,
            order: { select: { id: true, jobNumber: true, shopName: true, orderDate: true, deliveryStatus: true, actualDeliveryDate: true } },
          },
        },
      },
      orderBy: { workDate: 'asc' },
    });

    // Stock production has no order link, so its dispatch is matched by the
    // job number (the work item's modelNo) to a finished-stock row that has a
    // dispatch record. Dispatch is the only confirmed delivery signal for stock.
    const stockDispatches = await this.prisma.finishedStockItem.findMany({
      where: { sourceCustomerOrderItemId: null, sourcePartyOrderItemId: null, dispatchRecords: { some: {} } },
      select: { jobNumber: true, dispatchRecords: { select: { dispatchDate: true }, orderBy: { dispatchDate: 'desc' }, take: 1 } },
    });
    const stockDispatch = new Map<string, Date>();
    for (const f of stockDispatches) {
      const d = f.dispatchRecords[0]?.dispatchDate;
      if (d && !stockDispatch.has(f.jobNumber)) stockDispatch.set(f.jobNumber, d);
    }

    const stageIndex: Record<string, number> = { CARPENTER: 0, CARVING: 1, POLISH: 2 };
    const groups = new Map<string, any[]>();
    for (const r of rows as any[]) {
      const sourceKey = r.sourceCustomerOrderItemId ?? r.sourcePartyOrderItemId ?? 'STOCK';
      const key = `${sourceKey}::${r.batchId ?? r.id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(r);
    }

    const items: any[] = [];
    for (const [key, group] of groups) {
      if (isEmployee && !group.some((r) => r.carpenter?.userId === params.viewerUserId)) continue;

      const ordered = [...group].sort((a, b) => stageIndex[a.stage] - stageIndex[b.stage] || a.workDate.getTime() - b.workDate.getTime());
      const active = ordered.find((r) => r.status !== 'COMPLETED') ?? null;
      const current = active ?? ordered[ordered.length - 1];
      const allCompleted = !active;
      const first = ordered[0];
      const order = first.sourceCustomerOrderItem?.order ?? first.sourcePartyOrderItem?.order ?? null;
      const sourceType = first.sourceCustomerOrderItemId ? 'CUSTOMER_ORDER' : first.sourcePartyOrderItemId ? 'PARTY_ORDER' : 'STOCK_PRODUCTION';
      const money = !isEmployee;

      items.push({
        id: key,
        sourceType,
        sourceId: order?.id ?? null,
        sourceItemId: first.sourceCustomerOrderItemId ?? first.sourcePartyOrderItemId ?? null,
        productionId: first.batchId ?? first.id,
        orderNumber: first.sourceCustomerOrderItem ? first.sourceCustomerOrderItem.order.orderId : (first.sourcePartyOrderItem?.order.jobNumber ?? null),
        modelNo: first.modelNo ?? first.sourcePartyOrderItem?.modelNo ?? first.sourceCustomerOrderItem?.product?.modelNo ?? first.sourceCustomerOrderItem?.order?.cotTrack ?? null,
        productName: first.productName,
        category: first.category ?? null,
        size: [first.size, first.sizeUnit].filter(Boolean).join(' ') || null,
        quantity: first.quantity,
        colour: current.color ?? null,
        customerName: first.sourceCustomerOrderItem?.order.customerName ?? null,
        partyName: first.sourcePartyOrderItem?.order.shopName ?? null,
        currentWorkItemId: current.id,
        currentStage: allCompleted ? 'COMPLETED' : active.stage,
        employeeId: current.carpenter?.id ?? null,
        employeeName: current.carpenter?.name ?? null,
        workerPrice: money ? Number(current.price) : null,
        workerExtra: money ? Number(current.extra) : null,
        workerTotal: money ? Number(current.total) : null,
        productionStatus: allCompleted ? 'COMPLETED' : active.status,
        deliveryStatus: order ? order.deliveryStatus : (stockDispatch?.get(first.modelNo ?? "") ? "DISPATCHED" : null),
        dispatchDate: order ? null : (stockDispatch?.get(first.modelNo ?? "") ?? null),
        orderDate: order?.orderDate ?? null,
        productionDate: ordered.map((r) => r.startedAt ?? r.workDate).sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
        completedDate: allCompleted ? (ordered.map((r) => r.finishedAt).filter(Boolean).sort((a, b) => b.getTime() - a.getTime())[0] ?? null) : null,
        deliveryDate: order?.actualDeliveryDate ?? null,
        workItemIds: ordered.map((r) => r.id),
      });
    }

    const visible = items.filter((i) => {
      if (params.view === 'COMPLETED') return i.productionStatus === 'COMPLETED';
      if (params.view === 'DELIVERED') return i.sourceType === 'STOCK_PRODUCTION' ? i.deliveryStatus === 'DISPATCHED' : i.deliveryStatus === 'DELIVERED';
      return true;
    });
    visible.sort((a, b) => (b.productionDate?.getTime?.() ?? 0) - (a.productionDate?.getTime?.() ?? 0));
    return { items: visible, total: visible.length };
  }

  // "Old entry" - an already-finished job logged after the fact. Stored as
  // COMPLETED historical work with its worker price, extra and total kept
  // (never zeroed), so it counts toward that worker's earnings. Skips
  // assignment, WhatsApp and the live stage handoff on purpose - none of
  // that should fire for work that already happened.
  private async recordDirectWorkItem(dto: CreateWorkItemDto, userId: string, viewerRole?: Role) {
    if (viewerRole !== Role.SUPERADMIN) {
      throw new ForbiddenException('Only Super Admin can record a work entry as already completed');
    }
    if (!dto.carpenterId) {
      throw new BadRequestException('Choose the worker who did this work');
    }
    const carpenter = await this.prisma.carpenter.findUnique({ where: { id: dto.carpenterId } });
    if (!carpenter) throw new NotFoundException('Carpenter not found');
    await this.assertWorkerActive(carpenter.id);

    const price = dto.price ?? 0;
    const extra = dto.extra ?? 0;
    const quantity = dto.quantity ?? 1;
    const workDate = new Date(dto.workDate);
    const link = await this.modelNos.forWorkItem(dto.modelNo, dto.productId);

    const item = await this.prisma.carpenterWorkItem.create({
      data: {
        carpenterId: dto.carpenterId,
        stage: (dto.stage ?? 'CARPENTER') as any,
        workDate,
        modelNo: link.modelNo,
        productId: link.productId ?? undefined,
        productName: dto.productName,
        category: dto.category,
        size: dto.size,
        sizeUnit: dto.sizeUnit,
        price,
        extra,
        quantity,
        total: (price + extra) * quantity,
        status: 'COMPLETED',
        startedAt: workDate,
        finishedAt: workDate,
        entryType: 'HISTORICAL',
        notes: dto.notes,
        createdById: userId,
        assignedById: userId,
      },
    });

    await this.audit.log({
      userId,
      action: 'WORK_ITEM_RECORDED_DIRECT',
      targetType: 'CarpenterWorkItem',
      targetId: item.id,
      metadata: { carpenterId: dto.carpenterId, productName: dto.productName, price, extra, quantity, total: Number(item.total) },
    });

    return { ...item, whatsapp: null };
  }

  // Customer/Party Order production already gets an unassigned placeholder
  // CarpenterWorkItem the moment the order is created (see
  // StockAllocationService.allocate - it creates one whenever a line's
  // productionQty > 0, so it shows up as "Waiting" immediately, before any
  // employee is picked). The unified "Assign to Production" flow must claim
  // that same row instead of creating a second one - otherwise the order's
  // production quantity is silently double-counted the moment this is
  // called. Falls back to a fresh createWorkItem only if no such
  // placeholder exists (e.g. it was already claimed/completed before, and
  // this is a genuinely new stage/run).
  async assignSourceProduction(
    sourceInfo: {
      source: 'CUSTOMER_ORDER' | 'PARTY_ORDER';
      sourceCustomerOrderId?: string;
      sourceCustomerOrderItemId?: string;
      sourcePartyOrderItemId?: string;
      assignedById: string;
    },
    dto: CreateWorkItemDto,
    userId: string,
    viewerRole?: Role,
  ) {
    // sourceCustomerOrderItemId narrows to one line of a multi-product
    // Customer Order - without it, every line shares the same
    // sourceCustomerOrderId and this would just grab whichever placeholder
    // happened to be created first, regardless of which product was
    // actually picked in "Assign to Production".
    const placeholder = await this.prisma.carpenterWorkItem.findFirst({
      where: {
        sourceCustomerOrderId: sourceInfo.sourceCustomerOrderId,
        sourceCustomerOrderItemId: sourceInfo.sourceCustomerOrderItemId,
        sourcePartyOrderItemId: sourceInfo.sourcePartyOrderItemId,
        carpenterId: null,
        status: 'ASSIGNED',
      },
      orderBy: { createdAt: 'asc' },
    });

    if (!placeholder) {
      // No unclaimed placeholder left - either this line never had one (no
      // productionQty at order time) or it was already claimed by an
      // earlier "Assign to Production" call. Guard against the second
      // case explicitly: silently creating a second work item here would
      // double the batch (two Carpenter jobs, eventually two
      // FinishedStockItems, for units the order only needs once).
      const alreadyAssigned = await this.prisma.carpenterWorkItem.findFirst({
        where: {
          sourceCustomerOrderId: sourceInfo.sourceCustomerOrderId,
          sourceCustomerOrderItemId: sourceInfo.sourceCustomerOrderItemId,
          sourcePartyOrderItemId: sourceInfo.sourcePartyOrderItemId,
        },
      });
      if (alreadyAssigned) {
        throw new ConflictException(
          'Production has already been assigned for this line. Manage or reassign the existing job from Production / My Work instead of assigning it again.',
        );
      }

      const quantity = dto.quantity ?? 1;
      if (quantity <= 1) {
        const { whatsapp, ...workItem } = await this.createWorkItem(dto, userId, viewerRole, sourceInfo);
        return { ...workItem, items: [workItem], whatsapp };
      }

      // Each physical unit gets its own work item (quantity: 1) instead of
      // one row covering all of them, so each can later get its own Model
      // No via the existing per-row updateWorkItemModelNo endpoint - see
      // the plan note on why this only needs a row-count change, not a new
      // Model No mechanism. Notify once for the whole batch, not per row.
      const rows: Awaited<ReturnType<CarpenterService['createWorkItemRow']>>[] = [];
      for (let i = 0; i < quantity; i++) {
        rows.push(await this.createWorkItemRow({ ...dto, quantity: 1 }, userId, viewerRole, sourceInfo));
      }
      const whatsapp = await this.finalizeAssignment({ ...rows[0], quantity, total: Number(rows[0].total) * quantity }, dto.notifyWhatsapp);
      return { ...rows[0], items: rows, whatsapp };
    }

    const isWorkerSelfEntry = viewerRole === Role.CARPENTER || viewerRole === Role.CARVER || viewerRole === Role.POLISHER;
    const price = isWorkerSelfEntry ? 0 : (dto.price ?? 0);
    const extra = isWorkerSelfEntry ? 0 : (dto.extra ?? 0);
    const quantity = dto.quantity ?? placeholder.quantity;

    const effectiveStage = (dto.stage as unknown as Stage) ?? (placeholder.stage as Stage);
    const effectiveColor = dto.color?.trim() || placeholder.color || undefined;
    if (effectiveStage === 'POLISH' && !effectiveColor) {
      throw new BadRequestException('Colour is required when assigning production at the Polish stage.');
    }

    // quantity 1 keeps today's exact single-row behavior. quantity > 1:
    // the placeholder becomes unit #1 (keeps its id/history), and
    // (quantity - 1) fresh sibling rows are created alongside it, each
    // quantity: 1 - same reasoning as the no-placeholder branch above.
    const perUnitTotal = price + extra;
    const sharedBatchId = placeholder.batchId ?? randomUUID();
    const assigned = dto.modelNo ? await this.modelNos.forWorkItem(dto.modelNo, placeholder.productId) : null;
    const assignedModelNo = assigned?.modelNo ?? placeholder.modelNo;
    const workItem = await this.prisma.carpenterWorkItem.update({
      where: { id: placeholder.id },
      data: {
        carpenterId: dto.carpenterId,
        stage: dto.stage ?? placeholder.stage,
        workDate: new Date(dto.workDate),
        modelNo: assignedModelNo,
        ...(assigned?.productId && !placeholder.productId ? { productId: assigned.productId } : {}),
        category: dto.category,
        size: dto.size ?? placeholder.size,
        sizeUnit: dto.sizeUnit ?? placeholder.sizeUnit,
        price,
        extra,
        quantity: 1,
        total: perUnitTotal,
        notes: dto.notes,
        color: effectiveColor,
        batchId: sharedBatchId,
        assignedById: sourceInfo.assignedById,
      },
      include: { carpenter: { include: { team: true } } },
    });

    await this.audit.log({
      userId,
      action: 'WORK_ITEM_CREATED',
      targetType: 'CarpenterWorkItem',
      targetId: workItem.id,
      metadata: { productName: workItem.productName, carpenterName: workItem.carpenter?.name },
    });

    const siblings: (typeof workItem)[] = [];
    for (let i = 1; i < quantity; i++) {
      const sibling = await this.prisma.carpenterWorkItem.create({
        data: {
          carpenterId: dto.carpenterId,
          stage: dto.stage ?? placeholder.stage,
          workDate: new Date(dto.workDate),
          modelNo: assignedModelNo,
          productName: placeholder.productName,
          category: dto.category,
          size: dto.size ?? placeholder.size,
          sizeUnit: dto.sizeUnit ?? placeholder.sizeUnit,
          price,
          extra,
          quantity: 1,
          total: perUnitTotal,
          productId: placeholder.productId,
          notes: dto.notes,
          color: effectiveColor,
          batchId: sharedBatchId,
          assignedById: sourceInfo.assignedById,
          source: placeholder.source,
          sourceCustomerOrderId: placeholder.sourceCustomerOrderId,
          sourceCustomerOrderItemId: placeholder.sourceCustomerOrderItemId,
          sourcePartyOrderItemId: placeholder.sourcePartyOrderItemId,
          createdById: userId,
        },
        include: { carpenter: { include: { team: true } } },
      });
      await this.audit.log({
        userId,
        action: 'WORK_ITEM_CREATED',
        targetType: 'CarpenterWorkItem',
        targetId: sibling.id,
        metadata: { productName: sibling.productName, carpenterName: sibling.carpenter?.name },
      });
      siblings.push(sibling);
    }

    // Notify once for the whole batch, using the real total quantity/value
    // rather than the per-row quantity: 1 now stored on each unit.
    const whatsapp = await this.finalizeAssignment({ ...workItem, quantity, total: perUnitTotal * quantity }, dto.notifyWhatsapp);
    return { ...workItem, items: [workItem, ...siblings], whatsapp };
  }

  private async finalizeAssignment(
    workItem: {
      id: string;
      stage: string;
      productName: string;
      modelNo: string | null;
      quantity: number;
      category: string | null;
      size: string | null;
      sizeUnit?: string | null;
      color?: string | null;
      price: any;
      extra: any;
      total: any;
      workDate: Date;
      carpenter: { name: string; phone: string | null; workerType: WorkerType; team?: { groupId: string | null } | null } | null;
    },
    notifyWhatsapp: boolean | undefined,
  ) {
    if (workItem.carpenter) {
      await this.notifyStageEvent(
        workItem,
        'ASSIGNED',
        `${this.stageLabel(workItem.stage)} work assigned - ${workItem.productName}${workItem.modelNo ? ` (${workItem.modelNo})` : ''}, Qty ${workItem.quantity}${workItem.color ? `, Colour ${workItem.color}` : ''}, to ${workItem.carpenter.name}.`,
      );
    }

    let whatsapp: { sent: boolean; reason?: string } | undefined;
    if (notifyWhatsapp !== false && workItem.carpenter) {
      // A worker's own team group (if set) takes priority over the
      // type-wide default - lets two Carpenter crews each get notified in
      // their own group instead of one shared group for the category.
      const groupId = workItem.carpenter.team?.groupId || (await this.whatsapp.getGroupIdForWorkerType(workItem.carpenter.workerType));
      if (workItem.carpenter.phone || groupId) {
        whatsapp = await this.whatsapp.sendWorkAssignment({
          carpenterName: workItem.carpenter.name,
          phone: workItem.carpenter.phone,
          groupId,
          productName: workItem.productName,
          modelNo: workItem.modelNo,
          category: workItem.category,
          size: workItem.size,
          sizeUnit: workItem.sizeUnit,
          color: workItem.color,
          quantity: workItem.quantity,
          price: Number(workItem.price),
          extra: Number(workItem.extra),
          total: Number(workItem.total),
          workDate: workItem.workDate,
        });
      }
    }
    return whatsapp;
  }

  private stageLabel(stage: string) {
    return stage === 'CARPENTER' ? 'Carpenter' : stage === 'CARVING' ? 'Carving' : 'Polishing';
  }

  private async notifyStageEvent(workItem: { id: string }, type: string, message: string) {
    await this.notifications.notifyRoles([Role.SUPERADMIN, Role.ADMIN], {
      type,
      title: 'Production update',
      message,
      targetType: 'CarpenterWorkItem',
      targetId: workItem.id,
    });
  }

  // Auto-assign policy for stage handoff: whichever active worker of this
  // type currently has the fewest jobs still in flight (ASSIGNED/
  // IN_PROGRESS) picks up the new one - simple load balancing, not a
  // round-robin queue. Returns null (leave unassigned, manual "Assign" on
  // Production Control still works) when no worker of that type exists.
  //
  // When teamName is given (the finishing worker's own team), candidates
  // are scoped to that same team name first - a "Carpenter Team B" and a
  // "Carving Team B" are separate ProductionTeam rows (one per workerType),
  // matched here by name so work stays inside one team's pipeline instead
  // of silently jumping to whichever team happens to be less busy. Falls
  // through to the company-wide pool if that team has no active worker of
  // the needed type - a carpenter with no team, or whose team has no
  // matching next-stage team, behaves exactly as before.
  private async pickLeastBusyWorker(workerType: WorkerType, teamName?: string) {
    function pick<T extends { workItems: { id: string }[]; name: string }>(candidates: T[]): T | null {
      return candidates.length === 0 ? null : candidates.sort((a, b) => a.workItems.length - b.workItems.length || a.name.localeCompare(b.name))[0];
    }

    if (teamName) {
      const teamCandidates = await this.prisma.carpenter.findMany({
        where: { workerType, isActive: true, team: { name: teamName } },
        include: { workItems: { where: { status: { in: ['ASSIGNED', 'IN_PROGRESS'] } }, select: { id: true } } },
      });
      const teamPick = pick(teamCandidates);
      if (teamPick) return teamPick;
    }

    const candidates = await this.prisma.carpenter.findMany({
      where: { workerType, isActive: true },
      include: { workItems: { where: { status: { in: ['ASSIGNED', 'IN_PROGRESS'] } }, select: { id: true } } },
    });
    return pick(candidates);
  }

  async updateWorkItem(id: string, dto: UpdateWorkItemDto, userId?: string) {
    const existing = await this.prisma.carpenterWorkItem.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Work item not found');

    const previousCarpenterId = existing.carpenterId;

    // Recompute total from whichever of price/extra/quantity changed,
    // merged with the existing values - same rule as createWorkItem.
    const priceChanged = dto.price !== undefined || dto.extra !== undefined || dto.quantity !== undefined;
    const price = dto.price ?? Number(existing.price);
    const extra = dto.extra ?? Number(existing.extra);
    const quantity = dto.quantity ?? existing.quantity;

    // Assigning a worker to a Polish-stage item (whether it's a fresh
    // assignment or claiming an auto-handoff placeholder that has no colour
    // yet) requires a colour, same rule as createWorkItem/assignSourceProduction.
    const effectiveStage = (dto.stage as unknown as Stage) ?? (existing.stage as Stage);
    if (dto.carpenterId && effectiveStage === 'POLISH' && !(dto.color?.trim() || existing.color)) {
      throw new BadRequestException('Colour is required when assigning a worker at the Polish stage.');
    }

    // Manual correction of the work timeline (see UpdateWorkItemDto) -
    // deliberately overwrites rather than the "set once" guard
    // updateWorkStatus uses, since this is an explicit admin edit, not the
    // automatic status-transition side effect.
    const effectiveStartedAt = dto.startedAt ? new Date(dto.startedAt) : existing.startedAt;
    const effectiveFinishedAt = dto.finishedAt ? new Date(dto.finishedAt) : existing.finishedAt;
    if (effectiveStartedAt && effectiveFinishedAt && effectiveFinishedAt < effectiveStartedAt) {
      throw new BadRequestException('Work Finished date cannot be before Work Started date.');
    }

    // A changed Model No is validated (number only) and re-linked to the
    // product that owns it. The piece THIS run produced keeps its own link.
    let modelNoData: { modelNo?: string; productId?: string } = {};
    if (dto.modelNo !== undefined && dto.modelNo !== null && String(dto.modelNo).trim() !== '') {
      const link = await this.modelNos.forWorkItem(dto.modelNo, undefined);
      const linkedProduct = existing.productId ? await this.prisma.product.findUnique({ where: { id: existing.productId }, select: { sourceBatchId: true } }) : null;
      const ownPiece = !!linkedProduct && !!existing.batchId && linkedProduct.sourceBatchId === existing.batchId;
      modelNoData = { modelNo: link.modelNo, ...(link.productId && !ownPiece ? { productId: link.productId } : {}) };
    }

    const workItem = await this.prisma.carpenterWorkItem.update({
      where: { id },
      data: {
        carpenterId: dto.carpenterId,
        stage: dto.stage,
        workDate: dto.workDate ? new Date(dto.workDate) : undefined,
        ...modelNoData,
        productName: dto.productName,
        category: dto.category,
        size: dto.size,
        sizeUnit: dto.sizeUnit,
        price: dto.price,
        extra: dto.extra,
        quantity: dto.quantity,
        color: dto.color?.trim() || undefined,
        total: priceChanged ? (price + extra) * quantity : undefined,
        startedAt: dto.startedAt ? new Date(dto.startedAt) : undefined,
        finishedAt: dto.finishedAt ? new Date(dto.finishedAt) : undefined,
      },
      include: { carpenter: { include: { team: true } } },
    });

    let whatsapp: { sent: boolean; reason?: string } | undefined;
    const carpenterChanged = dto.carpenterId && dto.carpenterId !== previousCarpenterId;
    if (dto.notifyWhatsapp && carpenterChanged && workItem.carpenter) {
      const groupId = workItem.carpenter.team?.groupId || (await this.whatsapp.getGroupIdForWorkerType(workItem.carpenter.workerType));
      if (workItem.carpenter.phone || groupId) {
        whatsapp = await this.whatsapp.sendWorkAssignment({
          carpenterName: workItem.carpenter.name,
          phone: workItem.carpenter.phone,
          groupId,
          productName: workItem.productName,
          modelNo: workItem.modelNo,
          category: workItem.category,
          size: workItem.size,
          sizeUnit: workItem.sizeUnit,
          color: workItem.color,
          quantity: workItem.quantity,
          price: Number(workItem.price),
          extra: Number(workItem.extra),
          total: Number(workItem.total),
          workDate: workItem.workDate,
        });
      }
    }

    // Price/Extra/Qty here are worker pay - log every edit with the old and
    // new values, same as carpenter payment edits.
    const changed = Object.keys(dto).filter((k) => (dto as Record<string, unknown>)[k] !== undefined);
    await this.audit.log({
      userId,
      action: 'WORK_ITEM_UPDATED',
      targetType: 'CarpenterWorkItem',
      targetId: id,
      metadata: {
        fields: changed,
        before: { workDate: existing.workDate, modelNo: existing.modelNo, productName: existing.productName, category: existing.category, size: existing.size, quantity: existing.quantity, price: Number(existing.price), extra: Number(existing.extra), total: Number(existing.total) },
        after: { workDate: workItem.workDate, modelNo: workItem.modelNo, productName: workItem.productName, category: workItem.category, size: workItem.size, quantity: workItem.quantity, price: Number(workItem.price), extra: Number(workItem.extra), total: Number(workItem.total) },
      },
    });

    return { ...workItem, whatsapp };
  }

  async removeWorkItem(id: string, userId?: string, force = false, viewerRole?: Role) {
    const existing = await this.prisma.carpenterWorkItem.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Work item not found');

    // Once work has actually started (materials issued, quality-checked, or
    // finished), deleting the row would silently erase that trail rather
    // than just cancelling a not-yet-started assignment - block it the same
    // way every other "real history exists" delete in this app does.
    // ASSIGNED (nothing done yet) is the only status this is safe for.
    // Historical entries are exempt - they're created directly as COMPLETED
    // by design (see createHistoricalEntry), that's not "real progress" in
    // the live-workflow sense; the movement/QC check right below still
    // applies to them exactly the same as everything else.
    const statusBlocked = existing.entryType === 'LIVE' && existing.status !== 'ASSIGNED';
    const canForce = force && viewerRole === Role.SUPERADMIN;
    if (statusBlocked && !canForce) {
      if (force) throw new ForbiddenException('Only Super Admin can force this delete through');
      throw new ConflictException(
        `This work item is already ${existing.status.toLowerCase().replace('_', ' ')} and cannot be deleted - it has real production history. Use Cancel/Rework instead if it needs to be undone.`,
      );
    }
    const [movementCount, qcCount] = await Promise.all([
      this.prisma.stockMovement.count({ where: { workItemId: id } }),
      this.prisma.qualityCheck.count({ where: { workItemId: id } }),
    ]);
    const hasLinkedRecords = movementCount > 0 || qcCount > 0;
    if (hasLinkedRecords && !canForce) {
      if (force) throw new ForbiddenException('Only Super Admin can force this delete through');
      throw new ConflictException('This work item has material usage or quality check history and cannot be deleted.');
    }
    if (hasLinkedRecords) {
      // Force path (SUPERADMIN only): the material-usage/QC records
      // themselves survive - workItemId is nullable + SetNull on both -
      // they just lose the "which job was this for" link.
      await this.prisma.$transaction([
        this.prisma.stockMovement.updateMany({ where: { workItemId: id }, data: { workItemId: null } }),
        this.prisma.qualityCheck.updateMany({ where: { workItemId: id }, data: { workItemId: null } }),
      ]);
    }
    if ((statusBlocked || hasLinkedRecords) && userId) {
      await this.audit.log({
        userId,
        action: 'FORCE_DELETE_WORK_ITEM',
        targetType: 'CarpenterWorkItem',
        targetId: id,
        metadata: { productName: existing.productName, status: existing.status, movementCount, qcCount },
      });
    }

    await this.prisma.carpenterWorkItem.delete({ where: { id } });
    return { success: true };
  }

  async notifyWorkItem(id: string) {
    const workItem = await this.prisma.carpenterWorkItem.findUnique({ where: { id }, include: { carpenter: { include: { team: true } } } });
    if (!workItem) throw new NotFoundException('Work item not found');
    if (!workItem.carpenter) throw new ConflictException('This work item has no carpenter assigned');

    const groupId = workItem.carpenter.team?.groupId || (await this.whatsapp.getGroupIdForWorkerType(workItem.carpenter.workerType));
    if (!workItem.carpenter.phone && !groupId) {
      throw new ConflictException('Carpenter has no phone number on file and no team group is configured');
    }

    return this.whatsapp.sendWorkAssignment({
      carpenterName: workItem.carpenter.name,
      phone: workItem.carpenter.phone,
      groupId,
      productName: workItem.productName,
      modelNo: workItem.modelNo,
      category: workItem.category,
      size: workItem.size,
      sizeUnit: workItem.sizeUnit,
      quantity: workItem.quantity,
      price: Number(workItem.price),
      extra: Number(workItem.extra),
      total: Number(workItem.total),
      workDate: workItem.workDate,
    });
  }

  async findOneWorkItem(id: string, viewerRole?: Role) {
    const hide = viewerRole ? HIDE_FINANCIALS_FOR.includes(viewerRole) : false;
    const workItem = await this.prisma.carpenterWorkItem.findUnique({
      where: { id },
      include: {
        carpenter: { select: { id: true, name: true, phone: true, workerType: true } },
        createdBy: { select: { name: true } },
        stockMovements: { include: { rawMaterial: { select: { id: true, name: true, unit: true } } }, orderBy: { date: 'desc' } },
      },
    });
    if (!workItem) throw new NotFoundException('Work item not found');
    return stripWorkItemMoney(workItem, hide);
  }

  // --- Historical / Offline Entry ------------------------------------------
  // Deliberately NOT the live Assign -> Start -> End pipeline (see
  // createWorkItemRow/assignSourceProduction below) - this is a bulk, after-
  // the-fact recording of an old paper record. One historical "record" is
  // however many employee/stage lines it covers, all sharing one batchId
  // (the same field the live sequential handoff already uses to group a
  // Carpenter -> Carving -> Polish run) so they render and delete together.
  // Created directly as COMPLETED with no startedAt/finishedAt - that's what
  // keeps them out of every "active/pending" dashboard count and out of
  // Weekly Labour eligibility (finishedAt-gated / entryType-gated
  // respectively) without needing special-case filtering everywhere.

  private async validateHistoricalEntries(entries: CreateHistoricalWorkItemDto['entries']) {
    const carpenterIds = [...new Set(entries.map((e) => e.carpenterId))];
    const carpenters = await this.prisma.carpenter.findMany({ where: { id: { in: carpenterIds } } });
    const byId = new Map(carpenters.map((c) => [c.id, c]));
    for (const entry of entries) {
      const carpenter = byId.get(entry.carpenterId);
      if (!carpenter) throw new NotFoundException(`Worker not found for one of the entries (id: ${entry.carpenterId})`);
      if (!carpenter.isActive) throw new BadRequestException(`${carpenter.name} is deactivated. Activate them first to add work.`);
      const expectedType = WORKER_TYPE_FOR_STAGE[entry.stage as Stage];
      if (carpenter.workerType !== expectedType) {
        throw new BadRequestException(
          `${carpenter.name} is a ${carpenter.workerType.toLowerCase()} worker and can't be entered under the ${this.stageLabel(entry.stage)} stage.`,
        );
      }
    }
    return byId;
  }

  async createHistoricalEntry(dto: CreateHistoricalWorkItemDto, userId: string) {
    await this.validateHistoricalEntries(dto.entries);

    if (dto.sourceCustomerOrderId) {
      const order = await this.prisma.customerOrder.findUnique({ where: { id: dto.sourceCustomerOrderId } });
      if (!order) throw new NotFoundException('Customer order not found');
    }
    if (dto.sourcePartyOrderItemId) {
      const item = await this.prisma.partyOrderItem.findUnique({ where: { id: dto.sourcePartyOrderItemId } });
      if (!item) throw new NotFoundException('Party order item not found');
    }

    const batchId = randomUUID();
    const link = await this.modelNos.forWorkItem(dto.modelNo);
    const shared = {
      workDate: new Date(dto.workDate),
      modelNo: link.modelNo,
      productId: link.productId ?? undefined,
      productName: dto.productName,
      pattern: dto.pattern,
      size: dto.size,
      sizeUnit: dto.sizeUnit,
      source: dto.source as any,
      sourceCustomerOrderId: dto.source === 'CUSTOMER_ORDER' ? dto.sourceCustomerOrderId : undefined,
      sourceCustomerOrderItemId: dto.source === 'CUSTOMER_ORDER' ? dto.sourceCustomerOrderItemId : undefined,
      sourcePartyOrderItemId: dto.source === 'PARTY_ORDER' ? dto.sourcePartyOrderItemId : undefined,
      batchId,
      entryType: 'HISTORICAL' as const,
      status: 'COMPLETED' as const,
      price: 0,
      extra: 0,
      createdById: userId,
    };

    await this.prisma.$transaction(
      dto.entries.map((entry) =>
        this.prisma.carpenterWorkItem.create({
          data: {
            ...shared,
            carpenterId: entry.carpenterId,
            stage: entry.stage as any,
            quantity: entry.quantity ?? 1,
            total: 0,
            notes: entry.notes,
          },
        }),
      ),
    );

    await this.audit.log({
      userId,
      action: 'HISTORICAL_WORK_ENTRY_CREATED',
      targetType: 'CarpenterWorkItem',
      targetId: batchId,
      metadata: { modelNo: dto.modelNo, productName: dto.productName, lineCount: dto.entries.length },
    });

    return this.findOneHistoricalBatch(batchId);
  }

  private groupHistoricalBatches(items: Awaited<ReturnType<typeof this.prisma.carpenterWorkItem.findMany>>) {
    const batches = new Map<string, any[]>();
    for (const item of items as any[]) {
      const key = item.batchId ?? item.id;
      if (!batches.has(key)) batches.set(key, []);
      batches.get(key)!.push(item);
    }
    return [...batches.entries()].map(([batchId, entries]) => {
      const first = entries[0];
      return {
        batchId,
        workDate: first.workDate,
        modelNo: first.modelNo,
        productName: first.productName,
        pattern: first.pattern,
        size: first.size,
        sizeUnit: first.sizeUnit,
        source: first.source,
        sourceCustomerOrderId: first.sourceCustomerOrderId,
        sourceCustomerOrder: first.sourceCustomerOrder,
        sourceCustomerOrderItemId: first.sourceCustomerOrderItemId,
        sourcePartyOrderItemId: first.sourcePartyOrderItemId,
        sourcePartyOrderItem: first.sourcePartyOrderItem,
        createdBy: first.createdBy,
        createdAt: first.createdAt,
        entries: entries.map((e) => ({
          id: e.id,
          carpenterId: e.carpenterId,
          carpenter: e.carpenter,
          stage: e.stage,
          quantity: e.quantity,
          notes: e.notes,
        })),
      };
    });
  }

  private readonly historicalInclude = {
    carpenter: { select: { id: true, name: true, phone: true, workerType: true } },
    sourceCustomerOrder: { select: { id: true, orderId: true, customerName: true } },
    sourcePartyOrderItem: { select: { id: true, productName: true, order: { select: { id: true, shopName: true } } } },
    createdBy: { select: { id: true, name: true } },
  } as const;

  async findAllHistoricalBatches(params: {
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    carpenterId?: string;
    source?: string;
    page?: number;
    limit?: number;
  }) {
    const paginated = params.page != null;
    const page = params.page ?? 1;
    const limit = params.limit ?? 20;

    const items = await this.prisma.carpenterWorkItem.findMany({
      where: {
        entryType: 'HISTORICAL',
        carpenterId: params.carpenterId || undefined,
        source: (params.source as any) || undefined,
        workDate:
          params.dateFrom || params.dateTo
            ? { gte: params.dateFrom ? new Date(params.dateFrom) : undefined, lte: params.dateTo ? new Date(params.dateTo) : undefined }
            : undefined,
        OR: params.search
          ? [{ modelNo: { contains: params.search } }, { productName: { contains: params.search } }]
          : undefined,
      },
      include: this.historicalInclude,
      orderBy: { workDate: 'desc' },
    });

    const batches = this.groupHistoricalBatches(items).sort((a, b) => b.workDate.getTime() - a.workDate.getTime());
    if (!paginated) return batches;
    const { skip, take } = toSkipTake(page, limit);
    return paginate(batches.slice(skip, skip + take), batches.length, page, limit);
  }

  async findOneHistoricalBatch(batchId: string) {
    const items = await this.prisma.carpenterWorkItem.findMany({
      where: { batchId, entryType: 'HISTORICAL' },
      include: this.historicalInclude,
    });
    if (items.length === 0) throw new NotFoundException('Historical record not found');
    return this.groupHistoricalBatches(items)[0];
  }

  // Full replace, not a per-line diff - same "resubmit the whole set"
  // pattern CustomerOrdersService uses for items[]/galleryImageIds. Deletes
  // every existing line for this batch and recreates them fresh, still
  // under the same batchId, so it keeps behaving as one record.
  async updateHistoricalBatch(batchId: string, dto: CreateHistoricalWorkItemDto, userId: string) {
    const existing = await this.prisma.carpenterWorkItem.findMany({ where: { batchId, entryType: 'HISTORICAL' } });
    if (existing.length === 0) throw new NotFoundException('Historical record not found');

    await this.validateHistoricalEntries(dto.entries);
    if (dto.sourceCustomerOrderId) {
      const order = await this.prisma.customerOrder.findUnique({ where: { id: dto.sourceCustomerOrderId } });
      if (!order) throw new NotFoundException('Customer order not found');
    }
    if (dto.sourcePartyOrderItemId) {
      const item = await this.prisma.partyOrderItem.findUnique({ where: { id: dto.sourcePartyOrderItemId } });
      if (!item) throw new NotFoundException('Party order item not found');
    }

    const ids = existing.map((e) => e.id);
    const link = await this.modelNos.forWorkItem(dto.modelNo);
    const shared = {
      workDate: new Date(dto.workDate),
      modelNo: link.modelNo,
      productId: link.productId ?? undefined,
      productName: dto.productName,
      pattern: dto.pattern,
      size: dto.size,
      sizeUnit: dto.sizeUnit,
      source: dto.source as any,
      sourceCustomerOrderId: dto.source === 'CUSTOMER_ORDER' ? dto.sourceCustomerOrderId : undefined,
      sourceCustomerOrderItemId: dto.source === 'CUSTOMER_ORDER' ? dto.sourceCustomerOrderItemId : undefined,
      sourcePartyOrderItemId: dto.source === 'PARTY_ORDER' ? dto.sourcePartyOrderItemId : undefined,
      batchId,
      entryType: 'HISTORICAL' as const,
      status: 'COMPLETED' as const,
      price: 0,
      extra: 0,
      createdById: userId,
    };

    await this.prisma.$transaction([
      // These rows were created directly as COMPLETED with no real
      // downstream history (see removeWorkItem's historical carve-out) -
      // safe to delete outright as part of the same "replace on save" edit.
      this.prisma.stockMovement.updateMany({ where: { workItemId: { in: ids } }, data: { workItemId: null } }),
      this.prisma.qualityCheck.deleteMany({ where: { workItemId: { in: ids } } }),
      this.prisma.carpenterWorkItem.deleteMany({ where: { id: { in: ids } } }),
      ...dto.entries.map((entry) =>
        this.prisma.carpenterWorkItem.create({
          data: {
            ...shared,
            carpenterId: entry.carpenterId,
            stage: entry.stage as any,
            quantity: entry.quantity ?? 1,
            total: 0,
            notes: entry.notes,
          },
        }),
      ),
    ]);

    await this.audit.log({
      userId,
      action: 'HISTORICAL_WORK_ENTRY_UPDATED',
      targetType: 'CarpenterWorkItem',
      targetId: batchId,
      metadata: { modelNo: dto.modelNo, productName: dto.productName, lineCount: dto.entries.length },
    });

    return this.findOneHistoricalBatch(batchId);
  }

  async removeHistoricalBatch(batchId: string, userId: string) {
    const existing = await this.prisma.carpenterWorkItem.findMany({ where: { batchId, entryType: 'HISTORICAL' } });
    if (existing.length === 0) throw new NotFoundException('Historical record not found');

    const ids = existing.map((e) => e.id);
    const [movementCount, qcCount] = await Promise.all([
      this.prisma.stockMovement.count({ where: { workItemId: { in: ids } } }),
      this.prisma.qualityCheck.count({ where: { workItemId: { in: ids } } }),
    ]);
    if (movementCount > 0 || qcCount > 0) {
      throw new ConflictException('This historical record has material usage or quality check history and cannot be deleted.');
    }

    await this.prisma.carpenterWorkItem.deleteMany({ where: { id: { in: ids } } });

    await this.audit.log({
      userId,
      action: 'HISTORICAL_WORK_ENTRY_DELETED',
      targetType: 'CarpenterWorkItem',
      targetId: batchId,
      metadata: { modelNo: existing[0].modelNo, productName: existing[0].productName, lineCount: existing.length },
    });

    return { success: true };
  }

  async updateWorkStatus(id: string, dto: { status: string; qcNote?: string; force?: boolean }, viewerRole?: Role, userId?: string) {
    const existing = await this.prisma.carpenterWorkItem.findUnique({
      where: { id },
      include: { carpenter: { select: { name: true, team: { select: { name: true } } } } },
    });
    if (!existing) throw new NotFoundException('Work item not found');

    // A production employee (not Admin+) may only progress their own
    // assigned work, resolved via their linked Carpenter profile - never
    // someone else's item, even if they know its id.
    const isWorkerRole = viewerRole === Role.CARPENTER || viewerRole === Role.CARVER || viewerRole === Role.POLISHER;
    if (isWorkerRole) {
      const own = userId ? await this.prisma.carpenter.findUnique({ where: { userId } }) : null;
      if (!own || existing.carpenterId !== own.id) {
        throw new ForbiddenException('This work item is not assigned to you');
      }
    }

    // Stage-skip guard: a stage can only be marked COMPLETED/QUALITY_CHECK
    // if it's genuinely finished - the *pipeline itself* never lets a
    // request "complete" straight past Carving/Polish (those rows don't
    // exist yet until the previous stage hands off), so the only real skip
    // risk is an Admin manually completing an earlier stage while a later
    // one already has work logged against it out of order. Guard that.
    const wantsComplete = (dto.status === 'COMPLETED' || dto.status === 'QUALITY_CHECK') && existing.status !== dto.status;
    if (wantsComplete && existing.batchId) {
      const laterStages = STAGE_ORDER.slice(STAGE_ORDER.indexOf(existing.stage as Stage) + 1);
      if (laterStages.length) {
        const alreadyStarted = await this.prisma.carpenterWorkItem.findFirst({
          where: { batchId: existing.batchId, stage: { in: laterStages as any } },
        });
        if (alreadyStarted && viewerRole !== Role.SUPERADMIN && viewerRole !== Role.ADMIN) {
          throw new ConflictException('A later stage of this production run already exists - stages cannot be completed out of order.');
        }
      }
    }

    // Final-stage completion (POLISH, or any stage under Admin override)
    // does NOT jump straight to COMPLETED - it lands on QUALITY_CHECK
    // ("ready for verification"), and nothing is added to stock until
    // Admin explicitly calls verify(). A non-final stage instead hands off
    // to the next stage automatically.
    const isAdmin = viewerRole === Role.SUPERADMIN || viewerRole === Role.ADMIN;
    const isFinalStage = existing.stage === 'POLISH' || (dto.force && isAdmin);
    const clientWantsFinish = dto.status === 'COMPLETED';
    const effectiveStatus = clientWantsFinish ? (isFinalStage ? 'QUALITY_CHECK' : 'COMPLETED') : dto.status;

    const now = new Date();
    const updated = await this.prisma.carpenterWorkItem.update({
      where: { id },
      data: {
        status: effectiveStatus as any,
        qcNote: dto.qcNote,
        startedAt: dto.status === 'IN_PROGRESS' && !existing.startedAt ? now : undefined,
        finishedAt: (effectiveStatus === 'COMPLETED' || effectiveStatus === 'QUALITY_CHECK') && !existing.finishedAt ? now : undefined,
      },
    });

    const justFinishedStage = clientWantsFinish && existing.status !== 'COMPLETED' && existing.status !== ('QUALITY_CHECK' as any);
    if (justFinishedStage) {
      if (!isFinalStage) {
        // Hand off to the next stage automatically - same batch, qty,
        // source and links. Auto-assigns to whichever active worker of the
        // next stage's type currently has the fewest active jobs (load
        // balancing); if no such worker exists yet, it's created unassigned
        // and stays available for the manual "Assign" action on Production
        // Control - auto and manual assignment are both always available,
        // auto is just the first attempt.
        const nextStage = STAGE_ORDER[STAGE_ORDER.indexOf(existing.stage as Stage) + 1];
        const autoWorker = await this.pickLeastBusyWorker(ROLE_FOR_STAGE[nextStage] as unknown as WorkerType, existing.carpenter?.team?.name);
        const created = await this.prisma.carpenterWorkItem.create({
          data: {
            stage: nextStage as any,
            workDate: now,
            modelNo: existing.modelNo,
            productName: existing.productName,
            category: existing.category,
            size: existing.size,
            sizeUnit: existing.sizeUnit,
            // Carries a pre-set colour (entered at order/stock-production
            // creation time) all the way to the Polish stage automatically -
            // if set, the polisher already knows it the moment this job
            // auto-assigns, with no Admin "Set Colour" step needed.
            color: existing.color,
            price: 0,
            extra: 0,
            quantity: existing.quantity,
            total: 0,
            status: 'ASSIGNED',
            productId: existing.productId,
            batchId: existing.batchId,
            notes: existing.notes,
            carpenterId: autoWorker?.id,
            assignedById: autoWorker ? userId : undefined,
            source: existing.source,
            sourceCustomerOrderId: existing.sourceCustomerOrderId,
            sourcePartyOrderItemId: existing.sourcePartyOrderItemId,
            createdById: userId!,
          },
          include: { carpenter: { include: { team: true } } },
        });
        await this.notifyStageEvent(
          updated,
          'STAGE_HANDOFF',
          `${this.stageLabel(existing.stage)} completed ${existing.productName}${existing.modelNo ? ` (${existing.modelNo})` : ''} - Qty ${existing.quantity}. Sent to ${this.stageLabel(nextStage)}${
            autoWorker ? ` - auto-assigned to ${autoWorker.name}.` : ' - no available worker, please assign manually.'
          }`,
        );
        if (autoWorker) {
          await this.finalizeAssignment(created, true);
        }
      } else {
        await this.notifyStageEvent(
          updated,
          'READY_FOR_VERIFICATION',
          `${existing.productName}${existing.modelNo ? ` (${existing.modelNo})` : ''} - Qty ${existing.quantity} finished ${this.stageLabel(existing.stage)} and is ready for verification.`,
        );
      }
    }

    // Notify Super Admin/Admin of every genuine status transition (not a
    // re-save while already at that status) - same event for every worker
    // type (Carpenter/Polisher/Carver), since they all share this one
    // work-item status flow. The stage-finish transitions above already
    // send their own richer message; this generic one covers everything
    // else (ASSIGNED -> IN_PROGRESS, -> REWORK, ...) so nothing goes
    // unnoticed.
    if (dto.status !== existing.status) {
      await this.audit.log({
        userId,
        action: effectiveStatus === 'COMPLETED' ? 'WORK_ITEM_COMPLETED' : 'WORK_ITEM_STATUS_CHANGED',
        targetType: 'CarpenterWorkItem',
        targetId: id,
        metadata: {
          stage: existing.stage,
          modelNo: existing.modelNo,
          productName: existing.productName,
          carpenterName: existing.carpenter?.name,
          fromStatus: existing.status,
          toStatus: effectiveStatus,
        },
      });
    }

    return this.findOneWorkItem(id, viewerRole);
  }

  // Admin-only, explicit "Verify & Add to Stock" action - the only path
  // that actually creates real Product/FinishedStockItem rows. Replaces
  // the old behavior of doing this automatically the moment any stage hit
  // COMPLETED; now nothing reaches stock until an Admin has looked at it.
  async verifyAndAddToStock(id: string, userId: string) {
    const workItem = await this.prisma.carpenterWorkItem.findUnique({ where: { id } });
    if (!workItem) throw new NotFoundException('Work item not found');
    if (workItem.status !== 'QUALITY_CHECK') {
      // Idempotency guard - covers both "not ready yet" and "already
      // verified" (a verified item moves on to COMPLETED below), so a
      // duplicate click can never add the same units to stock twice.
      throw new ConflictException(
        workItem.status === 'COMPLETED'
          ? 'This production item has already been added to stock.'
          : 'This production item is not ready for verification yet.',
      );
    }

    await this.applyCompletionToStock(workItem, userId);

    const updated = await this.prisma.carpenterWorkItem.update({
      where: { id },
      data: { status: 'COMPLETED' },
    });

    await this.audit.log({
      userId,
      action: 'WORK_ITEM_VERIFIED',
      targetType: 'CarpenterWorkItem',
      targetId: id,
      metadata: { stage: workItem.stage, modelNo: workItem.modelNo, productName: workItem.productName, source: workItem.source },
    });

    await this.notifyStageEvent(
      updated,
      'ADDED_TO_STOCK',
      workItem.source === 'STOCK'
        ? `${workItem.productName}${workItem.modelNo ? ` (${workItem.modelNo})` : ''} - Qty ${workItem.quantity} verified and added to Godown Stock.`
        : `${workItem.productName}${workItem.modelNo ? ` (${workItem.modelNo})` : ''} - Qty ${workItem.quantity} verified and is ready for dispatch.`,
    );

    return this.findOneWorkItem(id);
  }

  // STOCK source -> creates one new Godown Stock row per completed unit
  // (manufacture with no order, spec section 7/A). Every Model No is
  // exactly one physical piece, never a quantity - a work item completing
  // 10 units creates 10 separate rows, each independently trackable/
  // sellable, all "Not Updated" until assigned a Model No individually
  // (except when the whole item is exactly 1 unit, in which case the
  // work item's own modelNo, if already typed, applies directly).
  // CUSTOMER_ORDER/PARTY_ORDER source -> creates a FinishedStockItem for
  // that job instead, ready for the existing Dispatch Pipeline, and never
  // touches Product/Godown Stock - this is what keeps order-bound
  // production from being double-counted as free stock.
  private async applyCompletionToStock(
    workItem: {
      id: string;
      source: string;
      productId: string | null;
      modelNo: string | null;
      productName: string;
      size: string | null;
      sizeUnit: string | null;
      quantity: number;
      sourceCustomerOrderId: string | null;
      sourcePartyOrderItemId: string | null;
      batchId: string | null;
      pieceModelNos?: unknown;
    },
    userId: string,
  ) {
    if (workItem.source === 'STOCK') {
      // Model Nos the Carpenter already entered per piece before verification
      // (see updateWorkItemPieceModelNo) - applied by position below.
      const pieceModelNos = Array.isArray(workItem.pieceModelNos) ? (workItem.pieceModelNos as (string | null)[]) : [];
      // productId, if set, is a reference design to copy descriptive
      // fields from (Finish/Size/Pattern/Price) - never a row to
      // increment, since a design and a physical unit aren't the same
      // thing under the one-piece-per-Model-No rule.
      const template = workItem.productId ? await this.prisma.product.findUnique({ where: { id: workItem.productId } }) : null;
      const singleModelNo = workItem.quantity === 1 ? workItem.modelNo : null;

      // Every piece's Model No is decided and checked BEFORE anything is
      // written. A Model No is a number owned by exactly one product, so
      // accepting this batch into stock never creates a second product for
      // a number that already has one:
      //   - no product has it       -> a new product (stock 1) is created
      //   - a catalogue-only master -> (stock 0, registered from an order)
      //                                this piece makes THAT product real
      //   - a real piece has it     -> refused with a clear message, unless
      //                                it is the piece this very batch
      //                                already added (a repeated request):
      //                                then nothing is added a second time.
      const plans = Array.from({ length: workItem.quantity }, (_, i) => {
        const raw = pieceModelNos[i] || (i === 0 && singleModelNo ? singleModelNo : undefined);
        return { index: i, modelNo: this.modelNos.lenient(raw) };
      });
      const wanted = plans.map((p) => p.modelNo).filter((v): v is string => !!v);
      if (new Set(wanted).size !== wanted.length) {
        throw new BadRequestException('Two pieces of this batch have the same Model No - fix it before verifying.');
      }
      const owners = new Map<string, Awaited<ReturnType<ModelNoService['findProduct']>>>();
      for (const n of wanted) {
        const owner = await this.modelNos.findProduct(n);
        if (!owner) continue;
        const mine = !!workItem.batchId && owner.sourceBatchId === workItem.batchId;
        if (owner.quantity > 0 && !mine) {
          throw new ConflictException(
            `Model No ${n} already belongs to "${owner.name}" in inventory (${owner.availableQuantity > 0 ? 'in stock' : 'already sold'}). Change this piece's Model No instead of adding it again.`,
          );
        }
        owners.set(n, owner);
      }

      await this.prisma.$transaction(async (tx) => {
        let firstId: string | null = null;
        for (const plan of plans) {
          const owner = plan.modelNo ? owners.get(plan.modelNo) : undefined;
          let productId: string;
          if (owner && owner.quantity > 0) {
            // already added by this same batch - never a second stock movement
            productId = owner.id;
          } else if (owner) {
            const claimed = await tx.product.updateMany({ where: { id: owner.id, quantity: 0 }, data: { quantity: 1, availableQuantity: 1, sourceBatchId: workItem.batchId } });
            if (claimed.count === 0) {
              throw new ConflictException(`Model No ${plan.modelNo} was just taken by another request - refresh and try again.`);
            }
            await tx.productStockMovement.create({
              data: {
                productId: owner.id,
                type: 'IN',
                quantity: 1,
                previousAvailable: 0,
                newAvailable: 1,
                reason: `Production → Stock (work item ${workItem.id}, existing catalogue Model No)`,
                createdById: userId,
              },
            });
            productId = owner.id;
          } else {
            let created;
            try {
              created = await tx.product.create({
                data: {
                  modelNo: plan.modelNo,
                  name: template?.name ?? workItem.productName,
                  category: template?.category ?? undefined,
                  modelSize: template?.modelSize ?? workItem.size ?? undefined,
                  materialFinish: template?.materialFinish ?? undefined,
                  sizeUnit: template?.sizeUnit ?? workItem.sizeUnit ?? undefined,
                  pattern: template?.pattern ?? undefined,
                  details: template?.details ?? undefined,
                  unit: template?.unit ?? undefined,
                  retailPrice: template?.retailPrice ?? 0,
                  wholesalePrice: template?.wholesalePrice ?? undefined,
                  costPrice: template?.costPrice ?? undefined,
                  quantity: 1,
                  availableQuantity: 1,
                  sourceBatchId: workItem.batchId,
                },
              });
            } catch (e) {
              if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
                throw new ConflictException(`Model No ${plan.modelNo} was just added by another request - refresh and try again.`);
              }
              throw e;
            }
            await tx.productStockMovement.create({
              data: {
                productId: created.id,
                type: 'IN',
                quantity: 1,
                previousAvailable: 0,
                newAvailable: 1,
                reason: `Production → Stock (work item ${workItem.id})`,
                createdById: userId,
              },
            });
            productId = created.id;
          }
          if (plan.index === 0) firstId = productId;
        }
        // Only when the work item is exactly one unit does "the product
        // this work item produced" resolve to a single row - link it so a
        // later Model No edit on the work item can still find it.
        if (workItem.quantity === 1 && firstId) {
          await tx.carpenterWorkItem.update({ where: { id: workItem.id }, data: { productId: firstId } });
        }
      });
      return;
    }

    // CUSTOMER_ORDER / PARTY_ORDER: file into FinishedStockItem, not stock.
    const jobNumber =
      (workItem.sourceCustomerOrderId
        ? (await this.prisma.customerOrder.findUnique({ where: { id: workItem.sourceCustomerOrderId } }))?.jobNumber
        : (await this.prisma.partyOrderItem.findUnique({ where: { id: workItem.sourcePartyOrderItemId! }, include: { order: true } }))?.order.jobNumber) ??
      workItem.modelNo ??
      workItem.id;

    await this.prisma.finishedStockItem.create({
      data: {
        jobNumber,
        productName: workItem.productName,
        quantity: workItem.quantity,
        completionDate: new Date(),
        status: 'AVAILABLE',
        productId: workItem.productId,
        sourceCustomerOrderId: workItem.sourceCustomerOrderId,
        sourcePartyOrderItemId: workItem.sourcePartyOrderItemId,
      },
    });
  }

  // Rebuilds a comma-joined list of every distinct Model No already entered
  // across the work items linked to one order (Customer) or one line
  // (Party) - used instead of a plain overwrite so that a quantity>1 line's
  // several work items (see assignSourceProduction) can each contribute
  // their own Model No without one unit's entry erasing another's.
  private async combinedModelNo(where: { sourceCustomerOrderId?: string; sourcePartyOrderItemId?: string }): Promise<string> {
    const items = await this.prisma.carpenterWorkItem.findMany({
      where: { ...where, modelNo: { not: null } },
      select: { modelNo: true },
      orderBy: { createdAt: 'asc' },
    });
    const distinct = [...new Set(items.map((i) => i.modelNo).filter((m): m is string => Boolean(m?.trim())))];
    return distinct.join(', ');
  }

  // Narrow, non-Admin-gated Model No entry for the employee who actually
  // did the work (spec: "Production Employee can update the Model No after
  // manufacturing"). Propagates to the linked order/stock record so it's
  // never just sitting on the work item disconnected from what it's for.
  async updateWorkItemModelNo(id: string, modelNo: string, userId: string) {
    // A Model No is just a number ("PO-NEW-2" is saved as 2).
    const trimmed = this.modelNos.requireClean(modelNo);

    const workItem = await this.prisma.carpenterWorkItem.findUnique({ where: { id } });
    if (!workItem) throw new NotFoundException('Work item not found');

    // Only the Carpenter/Carving stages ever know the Model No - it's
    // decided/carved into the piece while it's being made, not afterward
    // during Polish. Blocked regardless of who's asking (Admin included)
    // once the batch has moved past Carving.
    if (workItem.stage === 'POLISH') {
      throw new BadRequestException('Model No can only be entered during the Carpenter or Carving stage, not Polish.');
    }

    // A Model No is one physical piece - a work item covering more than
    // one unit can't pre-assign a single Model No to all of them. Once
    // production completes, each of the individually-created Godown Stock
    // rows gets its own Model No from Stock Management directly.
    if (workItem.source === 'STOCK' && workItem.quantity !== 1) {
      throw new BadRequestException(
        'This work item covers multiple units - assign a Model No to each piece individually in Stock Management after production completes.',
      );
    }

    // Only the piece THIS run produced (its Product was created by this
    // work item's batch) is renamed along with the work item. A linked
    // reference design or an existing product that merely shares the Model
    // No is never renamed - editing a work item must not change another
    // product's identity.
    const linked = workItem.productId ? await this.prisma.product.findUnique({ where: { id: workItem.productId } }) : null;
    const ownPiece = !!linked && !!workItem.batchId && linked.sourceBatchId === workItem.batchId;
    if (ownPiece) await this.modelNos.assertFree(trimmed, linked!.id);
    const owner = await this.modelNos.findProduct(trimmed);
    await this.prisma.carpenterWorkItem.update({
      where: { id },
      data: { modelNo: trimmed, ...(owner && !ownPiece ? { productId: owner.id } : {}) },
    });

    if (workItem.source === 'STOCK') {
      // Already completed (a single row exists) - keep it in sync. Not yet
      // completed - nothing to sync yet; applyCompletionToStock applies
      // this modelNo to the one row it creates.
      if (ownPiece) {
        try {
          await this.prisma.product.update({ where: { id: linked!.id }, data: { modelNo: trimmed } });
        } catch (e) {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') await this.modelNos.assertFree(trimmed, linked!.id);
          throw e;
        }
      }
    } else if (workItem.source === 'CUSTOMER_ORDER' && workItem.sourceCustomerOrderId) {
      // A quantity>1 line now becomes several work items (see
      // assignSourceProduction), each getting its own Model No via this
      // same endpoint - rebuilding the combined list from every linked work
      // item (rather than overwriting cotTrack with just this one value)
      // means entering unit 2's Model No never discards unit 1's.
      const cotTrack = await this.combinedModelNo({ sourceCustomerOrderId: workItem.sourceCustomerOrderId });
      await this.prisma.customerOrder.update({
        where: { id: workItem.sourceCustomerOrderId },
        data: { cotTrack, modelNoUpdatedById: userId, modelNoUpdatedAt: new Date() },
      });
    } else if (workItem.source === 'PARTY_ORDER' && workItem.sourcePartyOrderItemId) {
      const modelNo = await this.combinedModelNo({ sourcePartyOrderItemId: workItem.sourcePartyOrderItemId });
      await this.prisma.partyOrderItem.update({
        where: { id: workItem.sourcePartyOrderItemId },
        data: { modelNo, modelNoUpdatedById: userId, modelNoUpdatedAt: new Date() },
      });
      // Link the order line to the product with this Model No (never
      // overwrites a link it already has, never creates a product).
      const single = modelNo.includes(',') ? null : await this.modelNos.findProductId(modelNo);
      if (single) await this.prisma.partyOrderItem.updateMany({ where: { id: workItem.sourcePartyOrderItemId, productId: null }, data: { productId: single } });
    }

    await this.audit.log({
      userId,
      action: 'MODEL_NO_UPDATED',
      targetType: 'CarpenterWorkItem',
      targetId: id,
      metadata: { modelNo: trimmed, source: workItem.source },
    });

    return this.findOneWorkItem(id);
  }

  // Per-piece Model No entry for a multi-unit STOCK batch, entered by the
  // Carpenter as soon as they know it - never blocked on Admin
  // verification. Stored on the work item itself (pieceModelNos, index-
  // aligned to piece position) since no individual Product row exists yet
  // to attach a Model No to; applyCompletionToStock below carries these
  // values over onto the real rows it creates once the batch is verified,
  // so nothing entered here is ever lost or has to be re-typed.
  async updateWorkItemPieceModelNo(id: string, index: number, modelNo: string, userId: string) {
    const trimmed = this.modelNos.requireClean(modelNo);

    const workItem = await this.prisma.carpenterWorkItem.findUnique({ where: { id } });
    if (!workItem) throw new NotFoundException('Work item not found');

    if (workItem.stage === 'POLISH') {
      throw new BadRequestException('Model No can only be entered during the Carpenter or Carving stage, not Polish.');
    }
    if (workItem.source !== 'STOCK' || workItem.quantity <= 1) {
      throw new BadRequestException('This action is only for a multi-unit Stock Production batch.');
    }
    if (index < 0 || index >= workItem.quantity) {
      throw new BadRequestException(`Piece index out of range - this batch has ${workItem.quantity} pieces.`);
    }

    const existing = Array.isArray(workItem.pieceModelNos) ? (workItem.pieceModelNos as (string | null)[]) : [];
    const next = Array.from({ length: workItem.quantity }, (_, i) => existing[i] ?? null);
    next[index] = trimmed;

    // One number per piece: no two pieces of this batch share a Model No,
    // and a number that already belongs to another real piece in inventory
    // is refused now - not later, when the batch is verified.
    const keys = next.filter((v): v is string => !!v).map((v) => modelNoKey(v));
    if (new Set(keys).size !== keys.length) throw new BadRequestException('Two pieces of this batch have the same Model No.');
    const owner = await this.modelNos.findProduct(trimmed);
    if (owner && owner.quantity > 0 && !(workItem.batchId && owner.sourceBatchId === workItem.batchId)) {
      throw new ConflictException(`Model No ${trimmed} already belongs to "${owner.name}" in inventory - use a different Model No.`);
    }

    await this.prisma.carpenterWorkItem.update({ where: { id }, data: { pieceModelNos: next } });

    // Already verified (real Product rows exist) - keep the corresponding
    // row in sync too, same as updateWorkItemModelNo does for a
    // quantity=1 item. Not yet verified - nothing to sync yet;
    // applyCompletionToStock reads pieceModelNos directly when it creates
    // the rows.
    if (workItem.batchId) {
      const pieces = await this.prisma.product.findMany({
        where: { sourceBatchId: workItem.batchId },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      if (pieces[index]) {
        await this.modelNos.assertFree(trimmed, pieces[index].id);
        await this.prisma.product.update({ where: { id: pieces[index].id }, data: { modelNo: trimmed } });
      }
    }

    await this.audit.log({
      userId,
      action: 'PIECE_MODEL_NO_UPDATED',
      targetType: 'CarpenterWorkItem',
      targetId: id,
      metadata: { index, modelNo: trimmed },
    });

    return this.findOneWorkItem(id);
  }

  // Powers the Production Control Center: KPI counts plus the five
  // groupings (Today's Work / Waiting / Stock Production / Order
  // Production / Completed Today) in one query instead of the client
  // stitching several list calls together.
  async getDashboard() {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const items = await this.prisma.carpenterWorkItem.findMany({
      include: {
        carpenter: { select: { id: true, name: true, workerType: true } },
        stockMovements: { select: { id: true, unitCost: true } },
      },
      orderBy: { workDate: 'desc' },
    });

    const active = items.filter((w) => w.status === 'ASSIGNED' || w.status === 'IN_PROGRESS');
    const waiting = items.filter((w) => w.status === 'ASSIGNED' && !w.carpenterId);
    const readyForVerification = items.filter((w) => w.status === 'QUALITY_CHECK');
    const completedToday = items.filter((w) => w.finishedAt && new Date(w.finishedAt) >= startOfToday && w.status === 'COMPLETED');
    const todaysWork = items.filter((w) => new Date(w.workDate) >= startOfToday && (w.status === 'ASSIGNED' || w.status === 'IN_PROGRESS'));
    const stockProduction = items.filter((w) => w.source === 'STOCK' && (w.status === 'ASSIGNED' || w.status === 'IN_PROGRESS' || w.status === 'QUALITY_CHECK'));
    const orderProduction = items.filter((w) => w.source !== 'STOCK' && (w.status === 'ASSIGNED' || w.status === 'IN_PROGRESS' || w.status === 'QUALITY_CHECK'));

    const activeWorkerIds = new Set(active.filter((w) => w.carpenterId).map((w) => w.carpenterId));

    const materialsUsedTodayCount = await this.prisma.stockMovement.count({
      where: { type: 'OUT', date: { gte: startOfToday }, workItemId: { not: null } },
    });

    const perStagePending: Record<Stage, number> = { CARPENTER: 0, CARVING: 0, POLISH: 0 };
    for (const w of active) {
      if (w.stage in perStagePending) perStagePending[w.stage as Stage] += 1;
    }

    const strip = (w: (typeof items)[number]) => stripWorkItemMoney(w, false);

    return {
      kpis: {
        activeWorkers: activeWorkerIds.size,
        jobsInProgress: items.filter((w) => w.status === 'IN_PROGRESS').length,
        pendingByStage: perStagePending,
        readyForVerification: readyForVerification.length,
        stockProductionToday: todaysWork.filter((w) => w.source === 'STOCK').length,
        orderProductionToday: todaysWork.filter((w) => w.source !== 'STOCK').length,
        materialsUsedToday: materialsUsedTodayCount,
        completedToday: completedToday.length,
      },
      groups: {
        todaysWork: todaysWork.map(strip),
        waiting: waiting.map(strip),
        stockProduction: stockProduction.map(strip),
        orderProduction: orderProduction.map(strip),
        completedToday: completedToday.map(strip),
      },
    };
  }

  // --- Payments ------------------------------------------------------------

  // One payment is never recorded twice for a worker: a Voucher No. can
  // only be used once, and without a Voucher No. the same date + amount +
  // type is the same payment. Same rule the payment upload uses.
  private async assertPaymentNotDuplicate(
    carpenterId: string,
    p: { date: Date; amount: number; paymentType: string; reference?: string | null },
    excludeId?: string,
  ) {
    const norm = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    // Voucher No. 0 (or blank / "-") means "no number" and may repeat.
    const ref = /^0+$/.test(norm(p.reference)) ? '' : (p.reference ?? '').trim();
    const others = await this.prisma.carpenterPayment.findMany({
      where: { carpenterId, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { date: true, amount: true, paymentType: true, reference: true },
    });
    const day = (d: Date) => d.toISOString().slice(0, 10);
    if (ref) {
      const hit = others.find((o) => norm(o.reference) === norm(ref));
      if (hit) throw new ConflictException(`Voucher No. ${ref} is already recorded for this worker (${day(hit.date)}, Rs.${Number(hit.amount)})`);
      return;
    }
    const hit = others.find(
      (o) => /^0*$/.test(norm(o.reference)) && day(o.date) === day(p.date) && Number(o.amount) === Number(p.amount) && (o.paymentType ?? 'SALARY') === p.paymentType,
    );
    if (hit) throw new ConflictException(`This payment (${day(p.date)}, Rs.${Number(p.amount)}) is already recorded for this worker`);
  }

  async addPayment(carpenterId: string, dto: CreateCarpenterPaymentDto, userId: string) {
    await this.findOneCarpenter(carpenterId);
    await this.assertWorkerActive(carpenterId);
    await this.assertPaymentNotDuplicate(carpenterId, { date: new Date(dto.date), amount: dto.amount, paymentType: dto.paymentType ?? 'SALARY', reference: dto.reference });
    const payment = await this.prisma.carpenterPayment.create({
      data: {
        carpenterId,
        date: new Date(dto.date),
        amount: dto.amount,
        mode: dto.mode,
        note: dto.note,
        paymentType: dto.paymentType ?? 'SALARY',
        reference: dto.reference,
        createdById: userId,
      },
    });
    await this.audit.log({
      userId,
      action: 'CARPENTER_PAYMENT_ADDED',
      targetType: 'CarpenterPayment',
      targetId: payment.id,
      metadata: { carpenterId, amount: Number(payment.amount), paymentType: payment.paymentType, reference: payment.reference },
    });
    return this.findOneCarpenter(carpenterId);
  }

  async updatePayment(carpenterId: string, paymentId: string, dto: UpdateCarpenterPaymentDto, userId: string) {
    const existing = await this.prisma.carpenterPayment.findUnique({ where: { id: paymentId } });
    if (!existing || existing.carpenterId !== carpenterId) throw new NotFoundException('Payment not found');
    await this.assertPaymentNotDuplicate(
      carpenterId,
      {
        date: dto.date ? new Date(dto.date) : existing.date,
        amount: dto.amount ?? Number(existing.amount),
        paymentType: dto.paymentType ?? existing.paymentType ?? 'SALARY',
        reference: dto.reference !== undefined ? dto.reference : existing.reference,
      },
      paymentId,
    );
    const updated = await this.prisma.carpenterPayment.update({
      where: { id: paymentId },
      data: {
        date: dto.date ? new Date(dto.date) : undefined,
        amount: dto.amount,
        mode: dto.mode,
        note: dto.note,
        paymentType: dto.paymentType,
        reference: dto.reference,
      },
    });
    await this.audit.log({
      userId,
      action: 'CARPENTER_PAYMENT_UPDATED',
      targetType: 'CarpenterPayment',
      targetId: paymentId,
      metadata: {
        carpenterId,
        before: { amount: Number(existing.amount), paymentType: existing.paymentType, reference: existing.reference },
        after: { amount: Number(updated.amount), paymentType: updated.paymentType, reference: updated.reference },
      },
    });
    return this.findOneCarpenter(carpenterId);
  }

  async removePayment(carpenterId: string, paymentId: string, userId: string) {
    const payment = await this.prisma.carpenterPayment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.carpenterId !== carpenterId) throw new NotFoundException('Payment not found');
    await this.prisma.carpenterPayment.delete({ where: { id: paymentId } });
    await this.audit.log({
      userId,
      action: 'CARPENTER_PAYMENT_REMOVED',
      targetType: 'CarpenterPayment',
      targetId: paymentId,
      metadata: { carpenterId, amount: Number(payment.amount), paymentType: payment.paymentType, reference: payment.reference },
    });
    return this.findOneCarpenter(carpenterId);
  }
}
