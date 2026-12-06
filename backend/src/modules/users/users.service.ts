import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CompanyStatus,
  Prisma,
  UserRole,
  UserStatus,
  WorkerOperationalRole,
  WorkerOperationalStatus,
} from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import {
  assertCanCreateTargetRole,
  assertCanEditExistingUser,
  assertCanManageTargetRole,
  assertCanSetOtherUserPassword,
  assertInternalAdmin,
} from '../../common/auth/internal-rbac';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { PasswordService } from '../../common/crypto/password.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { toAvatarPublicUrl } from '../media/avatar-url';
import { RealtimeService } from '../realtime/realtime.service';
import { userRealtimePayload } from '../realtime/realtime-master-data.payload';
import { CreateUserDto, CreateSystemRoleUi } from './dto/create-user.dto';
import { ListUsersQueryDto } from './dto/list-users-query.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UpsertUserWorkerProfileDto } from './dto/upsert-user-worker-profile.dto';
import {
  DEFAULT_WORKER_ROLES,
  toWorkerProfileSummary,
  WORKER_PROFILE_SELECT,
  type UserWorkerProfileSummary,
} from './user-worker-profile.util';

const USER_LIST_SELECT = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  role: true,
  status: true,
  companyId: true,
  avatarPath: true,
  customRoleId: true,
  createdAt: true,
  updatedAt: true,
  lastLoginAt: true,
  lastActivityAt: true,
  company: { select: { id: true, name: true } },
  worker: { select: WORKER_PROFILE_SELECT },
} satisfies Prisma.UserSelect;

export type UserListRow = {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: UserRole;
  status: string;
  companyId: string | null;
  companyName: string | null;
  kind: 'system' | 'client';
  avatarUrl: string | null;
  customRoleId: string | null;
  workerProfile: UserWorkerProfileSummary | null;
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt: Date | null;
  lastActivityAt: Date | null;
};

/**
 * Older databases still carry the original `chk_user_company_role` CHECK that predates the
 * `viewer` / `inventory_controller` roles. Surface that as a clear 4xx instead of an opaque 500.
 */
export function rethrowRoleConstraintViolation(e: unknown): never {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  if (msg.includes('chk_user_company_role')) {
    throw new ConflictException(
      'This role is not enabled in the database yet (pending schema update). Choose another role or contact support.',
    );
  }
  throw e;
}

function mapSystemRoleToUserRole(ui: CreateSystemRoleUi): UserRole {
  switch (ui) {
    case 'super_admin':
      return UserRole.super_admin;
    case 'admin':
      return UserRole.wh_manager;
    case 'worker':
      return UserRole.wh_operator;
    case 'accountant':
      return UserRole.finance;
    case 'viewer':
      return UserRole.viewer;
    case 'inventory':
      return UserRole.inventory_controller;
    case 'oms_readonly':
      return UserRole.oms_readonly;
    case 'wms_readonly':
      return UserRole.wms_readonly;
    default:
      return UserRole.wh_operator;
  }
}

const SYSTEM_ROLES: UserRole[] = [
  UserRole.super_admin,
  UserRole.wh_manager,
  UserRole.wh_operator,
  UserRole.finance,
  UserRole.viewer,
  UserRole.inventory_controller,
  UserRole.oms_readonly,
  UserRole.wms_readonly,
];
const CLIENT_ROLES: UserRole[] = [UserRole.client_admin, UserRole.client_staff];

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly password: PasswordService,
    private readonly companyAccess: CompanyAccessService,
    private readonly realtime: RealtimeService,
  ) {}

  async list(
    actor: AuthPrincipal,
    query: ListUsersQueryDto,
  ): Promise<{ items: UserListRow[]; total: number; limit: number; offset: number }> {
    assertInternalAdmin(actor);
    const where = this.buildListWhere(actor, query);

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        orderBy: [{ email: 'asc' }],
        select: USER_LIST_SELECT,
        take: query.limit,
        skip: query.offset,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items: rows.map((u) => this.toListRow(u)),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  private buildListWhere(
    actor: AuthPrincipal,
    query: ListUsersQueryDto,
  ): Prisma.UserWhereInput {
    const kind = query.kind ?? 'all';
    const and: Prisma.UserWhereInput[] = [];

    if (kind === 'system') {
      and.push({ companyId: null });
    } else if (kind === 'client') {
      and.push({ companyId: { not: null } });
    }

    if (actor.tenantScope === 'restricted') {
      if (kind === 'client') {
        and.push({ companyId: { in: actor.authorizedCompanyIds } });
      } else if (kind === 'all') {
        and.push({
          OR: [
            { companyId: null },
            { companyId: { in: actor.authorizedCompanyIds } },
          ],
        });
      }
    }

    if (query.companyId && kind !== 'system') {
      this.companyAccess.assertCompanyAccess(actor, query.companyId);
      and.push({ companyId: query.companyId });
    }

    if (query.role) {
      and.push({ role: query.role });
    }

    if (query.search?.trim()) {
      const t = query.search.trim();
      and.push({
        OR: [
          { fullName: { contains: t, mode: 'insensitive' } },
          { email: { contains: t, mode: 'insensitive' } },
        ],
      });
    }

    return and.length ? { AND: and } : {};
  }

  /**
   * `kind` scopes the lookup: the warehouse-user screen only ever sees system users and the
   * client-user screen only client users. A mismatching id answers 404 without disclosing
   * the other user's name or email (V-038 / SEC-OBS-05).
   */
  async findById(
    id: string,
    actor: AuthPrincipal,
    kind: 'system' | 'client' = 'system',
  ): Promise<UserListRow> {
    assertInternalAdmin(actor);
    const u = await this.prisma.user.findUnique({
      where: { id },
      select: USER_LIST_SELECT,
    });
    if (!u) throw new NotFoundException('User not found.');
    if (Boolean(u.companyId) !== (kind === 'client')) {
      throw new NotFoundException('User not found.');
    }
    if (u.companyId) {
      this.companyAccess.assertCompanyAccess(actor, u.companyId);
    }
    return this.toListRow(u);
  }

  async getWorkerProfile(userId: string, actor: AuthPrincipal): Promise<UserWorkerProfileSummary | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, companyId: true, role: true, worker: { select: WORKER_PROFILE_SELECT } },
    });
    if (!user) throw new NotFoundException('User not found.');
    assertCanManageTargetRole(actor, user.role);
    if (user.companyId) {
      this.companyAccess.assertCompanyAccess(actor, user.companyId);
    }
    this.assertOperatorWorkerEligible(user.role, user.companyId);
    return toWorkerProfileSummary(user.worker);
  }

  async upsertWorkerProfile(
    userId: string,
    dto: UpsertUserWorkerProfileDto,
    actor: AuthPrincipal,
  ): Promise<UserWorkerProfileSummary> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        companyId: true,
        role: true,
        status: true,
        fullName: true,
        worker: { select: WORKER_PROFILE_SELECT },
      },
    });
    if (!user) throw new NotFoundException('User not found.');
    assertCanManageTargetRole(actor, user.role);
    if (user.companyId) {
      this.companyAccess.assertCompanyAccess(actor, user.companyId);
    }
    this.assertOperatorWorkerEligible(user.role, user.companyId);

    const tenantCompanyId = await this.resolveWorkerProvisionCompanyId(actor);

    const roles = dto.roles?.length ? dto.roles : undefined;
    const warehouseId =
      dto.warehouseId === undefined ? undefined : dto.warehouseId?.trim() || null;

    if (warehouseId) {
      const wh = await this.prisma.warehouse.findUnique({
        where: { id: warehouseId },
        select: { id: true },
      });
      if (!wh) {
        throw new NotFoundException('Warehouse not found. Choose a valid warehouse or leave blank for tenant-wide.');
      }
    }

    if (dto.linkWorkerId) {
      return this.linkExistingWorker(user, dto.linkWorkerId, tenantCompanyId, actor, {
        warehouseId,
        roles,
      });
    }

    if (user.worker) {
      return this.prisma.$transaction(async (tx) => {
        if (roles) {
          await tx.workerRoleAssignment.deleteMany({ where: { workerId: user.worker!.id } });
          await tx.workerRoleAssignment.createMany({
            data: roles.map((role) => ({ workerId: user.worker!.id, role })),
          });
        }
        const updated = await tx.worker.update({
          where: { id: user.worker!.id },
          data: {
            displayName: user.fullName,
            ...(warehouseId !== undefined ? { warehouseId } : {}),
            status:
              user.status === UserStatus.active
                ? WorkerOperationalStatus.active
                : WorkerOperationalStatus.inactive,
          },
          select: WORKER_PROFILE_SELECT,
        });
        return toWorkerProfileSummary(updated)!;
      });
    }

    if (!roles?.length) {
      throw new BadRequestException(
        'Choose at least one operational role (receiver, picker, packer, etc.) when creating a worker profile.',
      );
    }

    const resolvedWarehouseId =
      warehouseId === undefined
        ? await this.resolveWorkerWarehouseId(undefined)
        : warehouseId;

    const created = await this.prisma.worker.create({
      data: {
        companyId: tenantCompanyId,
        warehouseId: resolvedWarehouseId,
        displayName: user.fullName,
        userId: user.id,
        status:
          user.status === UserStatus.active
            ? WorkerOperationalStatus.active
            : WorkerOperationalStatus.inactive,
        roles: {
          createMany: {
            data: roles.map((role) => ({ role })),
          },
        },
      },
      select: WORKER_PROFILE_SELECT,
    });

    return toWorkerProfileSummary(created)!;
  }

  /** Resolve an assignable custom role id (must exist and be active). */
  private async assertAssignableCustomRole(customRoleId: string): Promise<void> {
    const role = await this.prisma.customRole.findUnique({
      where: { id: customRoleId },
      select: { id: true, isActive: true },
    });
    if (!role) throw new NotFoundException('Custom role not found.');
    if (!role.isActive) throw new ConflictException('Custom role is inactive.');
  }

  async create(dto: CreateUserDto, actor: AuthPrincipal) {
    assertInternalAdmin(actor);
    if (dto.customRoleId !== undefined) {
      if (dto.kind !== 'system') {
        throw new BadRequestException('Custom roles apply to warehouse (system) users only.');
      }
      if (actor.role !== UserRole.super_admin) {
        throw new ForbiddenException('Only super admin can assign custom roles.');
      }
      await this.assertAssignableCustomRole(dto.customRoleId);
    }
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.count({ where: { email } });
    if (existing) {
      throw new ConflictException('A user with this email already exists.');
    }

    const passwordHash = await this.password.hash(dto.password);

    if (dto.kind === 'system') {
      const role = mapSystemRoleToUserRole(dto.systemRole);
      assertCanCreateTargetRole(
        actor,
        role,
        'You cannot create an account with an equal or higher role.',
      );
      const tenantCompanyId =
        role === UserRole.wh_operator
          ? await this.resolveWorkerProvisionCompanyId(actor)
          : null;
      const shouldProvisionWorker = role === UserRole.wh_operator;

      const workerWarehouseId = shouldProvisionWorker
        ? await this.resolveWorkerWarehouseId(dto.workerWarehouseId)
        : null;

      return this.prisma.$transaction(async (tx) => {
        const u = await tx.user.create({
          data: {
            email,
            fullName: dto.fullName.trim(),
            phone: dto.phone?.trim() || null,
            passwordHash,
            role,
            companyId: null,
            ...(dto.customRoleId ? { customRoleId: dto.customRoleId } : {}),
          },
          select: USER_LIST_SELECT,
        });

        if (shouldProvisionWorker && tenantCompanyId) {
          await tx.worker.create({
            data: {
              companyId: tenantCompanyId,
              warehouseId: workerWarehouseId,
              displayName: dto.fullName.trim(),
              userId: u.id,
              roles: {
                createMany: {
                  data: DEFAULT_WORKER_ROLES.map((r) => ({ role: r })),
                },
              },
            },
          });
        }

        const row = this.toListRow(u);
        this.realtime.emitUserCreated(this.serializeUserForRealtime(row));
        return row;
      }).catch(rethrowRoleConstraintViolation);
    }

    assertCanCreateTargetRole(
      actor,
      dto.clientRole,
      'You cannot create an account with an equal or higher role.',
    );
    const companyId = this.companyAccess.resolveWriteCompanyId(actor, dto.companyId);

    const u = await this.prisma.user.create({
      data: {
        email,
        fullName: dto.fullName.trim(),
        phone: dto.phone?.trim() || null,
        passwordHash,
        role: dto.clientRole,
        companyId,
      },
      select: USER_LIST_SELECT,
    });

    const row = this.toListRow(u);
    this.realtime.emitUserCreated(this.serializeUserForRealtime(row));
    return row;
  }

  async update(id: string, dto: UpdateUserDto, actor: AuthPrincipal) {
    const keys = Object.keys(dto).filter((k) => dto[k as keyof UpdateUserDto] !== undefined);
    if (keys.length === 0) {
      throw new BadRequestException('No changes provided.');
    }

    const existing = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        companyId: true,
        role: true,
        fullName: true,
        status: true,
      },
    });
    if (!existing) throw new NotFoundException('User not found.');
    assertCanManageTargetRole(actor, existing.role);
    if (existing.companyId) {
      this.companyAccess.assertCompanyAccess(actor, existing.companyId);
    }

    const isStatusOnly = keys.length === 1 && keys[0] === 'status';
    if (!isStatusOnly) {
      assertCanEditExistingUser(actor);
    }
    if (dto.password !== undefined) {
      assertCanSetOtherUserPassword(actor);
    }

    const isSystem = existing.companyId === null;

    if (dto.email !== undefined) {
      const email = dto.email.trim().toLowerCase();
      const clash = await this.prisma.user.count({ where: { email, NOT: { id } } });
      if (clash) throw new ConflictException('A user with this email already exists.');
    }

    if (dto.role !== undefined) {
      if (isSystem && !SYSTEM_ROLES.includes(dto.role)) {
        throw new ConflictException('Invalid role for a system user.');
      }
      if (!isSystem && !CLIENT_ROLES.includes(dto.role)) {
        throw new ConflictException('Invalid role for a client user.');
      }
      assertCanCreateTargetRole(
        actor,
        dto.role,
        'You cannot assign an equal or higher role.',
      );
    }

    if (dto.customRoleId !== undefined) {
      if (!isSystem) {
        throw new ConflictException('Custom roles apply to warehouse (system) users only.');
      }
      if (actor.role !== UserRole.super_admin) {
        throw new ForbiddenException('Only super admin can assign custom roles.');
      }
      if (dto.customRoleId !== null) await this.assertAssignableCustomRole(dto.customRoleId);
    }

    if (dto.companyId !== undefined) {
      if (isSystem) {
        throw new ConflictException('Cannot set company on a system user.');
      }
      this.companyAccess.assertCompanyAccess(actor, dto.companyId);
    }

    const data: Prisma.UserUpdateInput = {};
    if (dto.email !== undefined) data.email = dto.email.trim().toLowerCase();
    if (dto.fullName !== undefined) data.fullName = dto.fullName.trim();
    if (dto.phone !== undefined) data.phone = dto.phone === null ? null : dto.phone.trim() || null;
    if (dto.password !== undefined) data.passwordHash = await this.password.hash(dto.password);
    if (dto.role !== undefined) data.role = dto.role;
    if (dto.status !== undefined) {
      data.status = dto.status;
      if (dto.status === UserStatus.inactive) {
        data.tokenVersion = { increment: 1 };
      }
    }
    if (dto.companyId !== undefined) data.company = { connect: { id: dto.companyId } };
    if (dto.customRoleId !== undefined) {
      data.customRole = dto.customRoleId === null ? { disconnect: true } : { connect: { id: dto.customRoleId } };
    }

    const effectiveRole = dto.role !== undefined ? dto.role : existing.role;
    const effectiveName =
      dto.fullName !== undefined ? dto.fullName.trim() : existing.fullName;
    const effectiveStatus =
      dto.status !== undefined ? dto.status : existing.status;

    return this.prisma.$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id },
        data,
        select: USER_LIST_SELECT,
      });

      if (dto.status === UserStatus.inactive) {
        await tx.authRefreshSession.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      if (isSystem) {
        await this.syncWorkerForSystemUser(tx, id, effectiveRole, effectiveName, effectiveStatus, actor);
      }

      const row = this.toListRow(u);
      this.realtime.emitUserUpdated(this.serializeUserForRealtime(row));
      if (dto.status === UserStatus.inactive || dto.role !== undefined) {
        this.realtime.emitAuthSessionChanged(id, {
          type: 'forced_logout',
          userId: id,
          reason: dto.status === UserStatus.inactive ? 'user_deactivated' : 'role_changed',
        });
      }
      return row;
    }).catch(rethrowRoleConstraintViolation);
  }

  async suspend(id: string, actor: AuthPrincipal) {
    return this.update(
      id,
      { status: UserStatus.inactive },
      actor,
    );
  }

  async remove(id: string, actor: AuthPrincipal) {
    if (actor.id === id) {
      throw new ForbiddenException('You cannot delete your own user account.');
    }
    const u = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, companyId: true, role: true },
    });
    if (!u) throw new NotFoundException('User not found.');
    assertCanManageTargetRole(actor, u.role);
    if (u.companyId) {
      this.companyAccess.assertCompanyAccess(actor, u.companyId);
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.worker.deleteMany({ where: { userId: id } });
        await tx.user.delete({ where: { id } });
      });
      this.realtime.emitUserDeleted(id, u.companyId);
      this.realtime.emitAuthSessionChanged(id, {
        type: 'forced_logout',
        userId: id,
        reason: 'user_deleted',
      });
      return { id, deleted: true as const };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
        throw new ConflictException(
          'This user cannot be deleted while related orders, ledger rows, or assignments exist. Suspend the account instead.',
        );
      }
      throw e;
    }
  }

  private assertOperatorWorkerEligible(role: UserRole, companyId: string | null) {
    if (companyId !== null) {
      throw new BadRequestException(
        'Worker profiles apply only to warehouse (system) operator accounts, not client portal users.',
      );
    }
    if (role !== UserRole.wh_operator) {
      throw new BadRequestException(
        'Only users with the Worker role can have a worker profile. Change the user role to Worker first.',
      );
    }
  }

  private async linkExistingWorker(
    user: {
      id: string;
      fullName: string;
      status: UserStatus;
      worker: Prisma.WorkerGetPayload<{ select: typeof WORKER_PROFILE_SELECT }> | null;
    },
    linkWorkerId: string,
    tenantCompanyId: string,
    actor: AuthPrincipal,
    opts: { warehouseId?: string | null; roles?: WorkerOperationalRole[] },
  ): Promise<UserWorkerProfileSummary> {
    if (user.worker) {
      throw new ConflictException(
        'This user already has a worker profile. Update the existing profile instead of linking another worker.',
      );
    }

    const orphan = await this.prisma.worker.findUnique({
      where: { id: linkWorkerId },
      select: {
        id: true,
        companyId: true,
        userId: true,
        displayName: true,
      },
    });
    if (!orphan) {
      throw new NotFoundException('Worker profile not found. Refresh the worker list and try again.');
    }
    this.companyAccess.validateResourceOwnership(actor, orphan);
    if (
      actor.tenantScope !== 'all' &&
      orphan.companyId !== tenantCompanyId
    ) {
      throw new ConflictException(
        'The selected worker profile belongs to a different client tenant. Switch tenant and try again.',
      );
    }
    if (orphan.userId && orphan.userId !== user.id) {
      throw new ConflictException(
        'That worker profile is already linked to another user. Choose an unlinked worker or create a new profile.',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (opts.roles?.length) {
        await tx.workerRoleAssignment.deleteMany({ where: { workerId: orphan.id } });
        await tx.workerRoleAssignment.createMany({
          data: opts.roles.map((role) => ({ workerId: orphan.id, role })),
        });
      }
      return tx.worker.update({
        where: { id: orphan.id },
        data: {
          userId: user.id,
          displayName: user.fullName,
          ...(opts.warehouseId !== undefined ? { warehouseId: opts.warehouseId } : {}),
          status:
            user.status === UserStatus.active
              ? WorkerOperationalStatus.active
              : WorkerOperationalStatus.inactive,
        },
        select: WORKER_PROFILE_SELECT,
      });
    });

    return toWorkerProfileSummary(updated)!;
  }

  private async syncWorkerForSystemUser(
    tx: Prisma.TransactionClient,
    userId: string,
    role: UserRole,
    displayName: string,
    userStatus: UserStatus,
    actor: AuthPrincipal,
  ) {
    const worker = await tx.worker.findUnique({ where: { userId } });
    const userInactive = userStatus === UserStatus.inactive;

    if (userInactive || role !== UserRole.wh_operator) {
      if (worker) {
        await tx.worker.update({
          where: { id: worker.id },
          data: { status: WorkerOperationalStatus.inactive, displayName },
        });
      }
      return;
    }

    const tenantCompanyId = await this.resolveWorkerProvisionCompanyId(actor);

    if (worker) {
      const wh001Id = await this.resolveWorkerWarehouseId(undefined);
      await tx.worker.update({
        where: { id: worker.id },
        data: {
          displayName,
          status: WorkerOperationalStatus.active,
          ...(worker.warehouseId ? {} : { warehouseId: wh001Id }),
        },
      });
      return;
    }

    const wh001Id = await this.resolveWorkerWarehouseId(undefined);
    await tx.worker.create({
      data: {
        companyId: tenantCompanyId,
        warehouseId: wh001Id,
        displayName,
        userId,
        roles: {
          createMany: {
            data: DEFAULT_WORKER_ROLES.map((r) => ({ role: r })),
          },
        },
      },
    });
  }

  /**
   * Bookkeeping company for worker rows. WH-001 operators serve all clients; global admins
   * may provision without an active session tenant.
   */
  private async resolveWorkerProvisionCompanyId(
    actor: AuthPrincipal,
    explicitCompanyId?: string | null,
  ): Promise<string> {
    const trimmed = explicitCompanyId?.trim();
    if (trimmed) {
      this.companyAccess.assertCompanyAccess(actor, trimmed);
      return trimmed;
    }
    if (actor.companyId) {
      this.companyAccess.assertCompanyAccess(actor, actor.companyId);
      return actor.companyId;
    }
    const first = await this.prisma.company.findFirst({
      where: { status: CompanyStatus.active },
      orderBy: { name: 'asc' },
      select: { id: true },
    });
    if (!first) {
      throw new BadRequestException(
        'No active client company exists to provision a warehouse operator profile.',
      );
    }
    return first.id;
  }

  /** Default warehouse workers to WH-001 when no explicit warehouse is sent. */
  private async resolveWorkerWarehouseId(explicitId?: string): Promise<string | null> {
    const trimmed = explicitId?.trim();
    if (trimmed) {
      const wh = await this.prisma.warehouse.findUnique({
        where: { id: trimmed },
        select: { id: true },
      });
      if (!wh) throw new NotFoundException('Warehouse not found.');
      return wh.id;
    }
    const main = await this.prisma.warehouse.findUnique({
      where: { code: 'WH-001' },
      select: { id: true },
    });
    return main?.id ?? null;
  }

  private serializeUserForRealtime(row: UserListRow) {
    return userRealtimePayload({
      ...row,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
      lastActivityAt: row.lastActivityAt?.toISOString() ?? null,
    });
  }

  private toListRow(
    u: Prisma.UserGetPayload<{ select: typeof USER_LIST_SELECT }>,
  ): UserListRow {
    return {
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      phone: u.phone,
      role: u.role,
      status: u.status,
      companyId: u.companyId,
      companyName: u.company?.name ?? null,
      kind: u.companyId ? 'client' : 'system',
      avatarUrl: toAvatarPublicUrl(u.avatarPath),
      customRoleId: u.customRoleId ?? null,
      workerProfile: toWorkerProfileSummary(u.worker),
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
      lastLoginAt: u.lastLoginAt,
      lastActivityAt: u.lastActivityAt,
    };
  }

  /** O-11 — list custom roles (super_admin only). */
  async listCustomRoles(actor: AuthPrincipal) {
    assertInternalAdmin(actor);
    if (actor.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can manage custom roles.');
    }
    return this.prisma.customRole.findMany({
      include: { permissions: true, _count: { select: { users: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async createCustomRole(
    actor: AuthPrincipal,
    dto: { name: string; description?: string; isActive?: boolean; permissions?: Array<{ module: string; action: string; allowed: boolean }> },
  ) {
    assertInternalAdmin(actor);
    if (actor.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can manage custom roles.');
    }
    const name = dto.name.trim();
    const existing = await this.prisma.customRole.findFirst({ where: { name } });
    if (existing) throw new ConflictException(`Custom role "${name}" already exists.`);
    return this.prisma.customRole.create({
      data: {
        name,
        description: dto.description?.trim() || null,
        isActive: dto.isActive ?? true,
        createdBy: actor.id,
        permissions: dto.permissions?.length
          ? {
              create: dto.permissions.map((p) => ({
                module: p.module.trim(),
                action: p.action.trim(),
                allowed: p.allowed,
              })),
            }
          : undefined,
      },
      include: { permissions: true },
    });
  }

  async updateCustomRole(
    actor: AuthPrincipal,
    id: string,
    dto: { name?: string; description?: string; isActive?: boolean; permissions?: Array<{ module: string; action: string; allowed: boolean }> },
  ) {
    assertInternalAdmin(actor);
    if (actor.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can manage custom roles.');
    }
    const role = await this.prisma.customRole.findUnique({ where: { id } });
    if (!role) throw new NotFoundException('Custom role not found.');
    if (dto.name && dto.name.trim() !== role.name) {
      const clash = await this.prisma.customRole.findFirst({
        where: { name: dto.name.trim(), NOT: { id } },
      });
      if (clash) throw new ConflictException(`Custom role "${dto.name.trim()}" already exists.`);
    }
    return this.prisma.$transaction(async (tx) => {
      if (dto.permissions) {
        await tx.customRolePermission.deleteMany({ where: { roleId: id } });
        if (dto.permissions.length) {
          await tx.customRolePermission.createMany({
            data: dto.permissions.map((p) => ({
              roleId: id,
              module: p.module.trim(),
              action: p.action.trim(),
              allowed: p.allowed,
            })),
          });
        }
      }
      return tx.customRole.update({
        where: { id },
        data: {
          ...(dto.name ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        include: { permissions: true, _count: { select: { users: true } } },
      });
    });
  }

  async deleteCustomRole(actor: AuthPrincipal, id: string) {
    assertInternalAdmin(actor);
    if (actor.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can manage custom roles.');
    }
    const role = await this.prisma.customRole.findUnique({
      where: { id },
      include: { _count: { select: { users: true } } },
    });
    if (!role) throw new NotFoundException('Custom role not found.');
    if (role._count.users > 0) {
      throw new BadRequestException('Unassign users from this custom role before deleting it.');
    }
    await this.prisma.customRole.delete({ where: { id } });
    return { ok: true };
  }
}
