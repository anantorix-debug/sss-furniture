import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { CustomerOrdersService } from './customer-orders.service';
import { CreateCustomerOrderDto } from './dto/create-customer-order.dto';
import { UpdateCustomerOrderDto } from './dto/update-customer-order.dto';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { UpdatePaymentDto } from './dto/update-payment.dto';
import { AssignProductionDto } from './dto/assign-production.dto';
import { AssignEmployeeDto } from './dto/assign-employee.dto';
import { UpdateModelNoDto } from './dto/update-model-no.dto';
import { UpdateModelNoDateDto } from './dto/update-model-no-date.dto';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import { CurrentUser, AuthUser } from '../../../common/decorators/current-user.decorator';
import { OrderWorkEntriesService } from '../work-entries/order-work-entries.service';
import { CreateOrderWorkEntryDto } from '../work-entries/dto/create-order-work-entry.dto';

@UseGuards(JwtAuthGuard, RolesGuard)
@ApiTags('Customer Orders')
@ApiBearerAuth()
@Controller('customer-orders')
export class CustomerOrdersController {
  constructor(
    private service: CustomerOrdersService,
    private workEntries: OrderWorkEntriesService,
  ) {}

  @Get()
  findAll(
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.service.findAll({
      status,
      search,
      viewerRole: user?.role as Role,
      page: page ? parseInt(page, 10) : undefined,
      limit: limit ? parseInt(limit, 10) : undefined,
    });
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() user?: AuthUser) {
    return this.service.findOne(id, user?.role as Role);
  }

  // Creating/editing a sales order (with its price) is not "work" CRUD -
  // Admin+ only. The one thing a Carpenter/Polisher can change on an order
  // is its Model No, via the dedicated endpoint below.
  @Roles(Role.ADMIN)
  @Post()
  create(@Body() dto: CreateCustomerOrderDto, @CurrentUser() user: AuthUser) {
    return this.service.create(dto, user.userId);
  }

  @Roles(Role.ADMIN)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateCustomerOrderDto, @Query('force') force: string | undefined, @CurrentUser() user: AuthUser) {
    return this.service.update(id, dto, user.userId, force === 'true', user.role as Role);
  }

  // force=true (SUPERADMIN only, re-checked in the service - see the note
  // on CustomerOrdersService.remove) bypasses the "production already
  // in progress/completed" block and deletes the line/order anyway.
  @Roles(Role.ADMIN)
  @Delete(':id')
  remove(@Param('id') id: string, @Query('force') force: string | undefined, @CurrentUser() user: AuthUser) {
    return this.service.remove(id, user.userId, force === 'true', user.role as Role);
  }

  @Roles(Role.ADMIN)
  @Post(':id/payments')
  addPayment(@Param('id') id: string, @Body() dto: CreatePaymentDto, @CurrentUser() user: AuthUser) {
    return this.service.addPayment(id, dto, user.userId);
  }

  @Roles(Role.ADMIN)
  @Patch(':id/payments/:paymentId')
  updatePayment(@Param('id') id: string, @Param('paymentId') paymentId: string, @Body() dto: UpdatePaymentDto, @CurrentUser() user: AuthUser) {
    return this.service.updatePayment(id, paymentId, dto, user.userId);
  }

  @Roles(Role.ADMIN)
  @Delete(':id/payments/:paymentId')
  removePayment(@Param('id') id: string, @Param('paymentId') paymentId: string) {
    return this.service.removePayment(id, paymentId);
  }

  // Manual "who worked this order" log - see OrderWorkEntriesService. Shown
  // and entered directly on this order's own edit form, not a separate page.
  @Roles(Role.ADMIN)
  @Get(':id/work-entries')
  listWorkEntries(@Param('id') id: string) {
    return this.workEntries.listForCustomerOrder(id);
  }

  @Roles(Role.ADMIN)
  @Post(':id/work-entries')
  addWorkEntry(@Param('id') id: string, @Body() dto: CreateOrderWorkEntryDto, @CurrentUser() user: AuthUser) {
    return this.workEntries.createForCustomerOrder(id, dto, user.userId);
  }

  @Roles(Role.ADMIN)
  @Delete(':id/work-entries/:entryId')
  removeWorkEntry(@Param('entryId') entryId: string, @CurrentUser() user: AuthUser) {
    return this.workEntries.remove(entryId, user.userId);
  }

  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Post(':id/assign-production')
  assignProduction(@Param('id') id: string, @Body() dto: AssignProductionDto, @CurrentUser() user: AuthUser) {
    return this.service.assignProduction(id, dto, user.userId, user.role as Role);
  }

  // Per-line assignment for the multi-product flow - see the note on
  // CustomerOrdersService.assignItemProduction.
  @Roles(Role.ADMIN, Role.SUPERADMIN)
  @Post(':id/items/:itemId/assign-production')
  assignItemProduction(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: AssignProductionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.assignItemProduction(id, itemId, dto, user.userId, user.role as Role);
  }

  @Roles(Role.SUPERADMIN)
  @Post(':id/assign-employee')
  assignEmployee(@Param('id') id: string, @Body() dto: AssignEmployeeDto, @CurrentUser() user: AuthUser) {
    return this.service.assignEmployee(id, dto, user.userId);
  }

  // Model No entry is Carpenter-only - Carving and Polish never get this
  // action, matching the same rule on the work-item-level endpoint
  // (CarpenterController.updateWorkItemModelNo).
  @Roles(Role.CARPENTER)
  @Post(':id/model-no')
  updateModelNo(@Param('id') id: string, @Body() dto: UpdateModelNoDto, @CurrentUser() user: AuthUser) {
    return this.service.updateModelNo(id, dto, user);
  }

  @Roles(Role.SUPERADMIN)
  @Patch(':id/model-no-date')
  updateModelNoDate(@Param('id') id: string, @Body() dto: UpdateModelNoDateDto, @CurrentUser() user: AuthUser) {
    return this.service.updateModelNoDate(id, dto, user);
  }

  @Roles(Role.ADMIN)
  @Get(':id/pdf')
  async downloadPdf(
    @Param('id') id: string,
    @Res() res: Response,
    @Query('recipientType') recipientType?: string,
    @Query('type') type?: string,
  ) {
    const employee = recipientType === 'employee';
    const order = await this.service.findOne(id);
    const docType = this.service.pdfDocType(order, type);
    const buffer = await this.service.generatePdf(id, employee ? 'employee' : 'customer', docType);
    const name = employee ? 'Order Details' : docType === 'bill' ? 'Bill' : 'Estimate';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${name} - ${order.orderId}.pdf"`);
    res.send(buffer);
  }

  @Roles(Role.ADMIN)
  @Post(':id/send-whatsapp')
  sendWhatsapp(@Param('id') id: string) {
    return this.service.sendPdfToCustomer(id);
  }
}
