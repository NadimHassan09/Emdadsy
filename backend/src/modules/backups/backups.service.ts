import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BackupJobStatus, BackupJobType, Prisma, UserRole, UserStatus } from '@prisma/client';
import { createReadStream } from 'fs';
import { copyFile, unlink } from 'fs/promises';
import type { Readable } from 'stream';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { isInternalAdminRole } from '../../common/auth/rbac-policy';
import { PrismaService } from '../../common/prisma/prisma.service';
import { BackupConfig } from './backup-config';
import { BackupDriveSyncService } from './backup-drive-sync.service';
import { BackupDownloadTokenService } from './backup-download-token.service';
import { BackupFactoryResetService } from './backup-factory-reset.service';
import { BackupMaintenanceService } from './backup-maintenance.service';
import { BackupManifest, BackupStorageService } from './backup-storage.service';
import { BackupOperationsService } from './backup-operations.service';
import { BackupPgToolsService } from './backup-pg-tools.service';
import { BackupRestoreRunnerService } from './backup-restore-runner.service';
import { BackupRunnerService } from './backup-runner.service';
import { BackupManualGateService } from './backup-manual-gate.service';
import { BackupStoragePolicyService } from './backup-storage-policy.service';
import { CreateBackupDto } from './dto/create-backup.dto';
import { FactoryResetDto } from './dto/factory-reset.dto';
import { ListBackupsQueryDto, BACKUP_HISTORY_JOB_TYPES } from './dto/list-backups-query.dto';
import { RestoreBackupDto } from './dto/restore-backup.dto';

const DOWNLOADABLE_BACKUP_TYPES: BackupJobType[] = [
  BackupJobType.manual,
  BackupJobType.scheduled,
  BackupJobType.upload,
  BackupJobType.pre_snapshot,
];

@Injectable()
export class BackupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly backupConfig: BackupConfig,
    private readonly storage: BackupStorageService,
    private readonly runner: BackupRunnerService,
    private readonly restoreRunner: BackupRestoreRunnerService,
    private readonly factoryResetRunner: BackupFactoryResetService,
    private readonly operations: BackupOperationsService,
    private readonly maintenance: BackupMaintenanceService,
    private readonly pg: BackupPgToolsService,
    private readonly downloadTokens: BackupDownloadTokenService,
    private readonly driveSync: BackupDriveSyncService,
    private readonly storagePolicy: BackupStoragePolicyService,
    private readonly manualGate: BackupManualGateService,
  ) {}

  private assertEnabled(): void {
    if (!this.backupConfig.enabled) {
      throw new ServiceUnavailableException('Backup feature is disabled.');
    }
  }

  private assertCanRead(user: AuthPrincipal): void {
    if (!isInternalAdminRole(user.role)) {
      throw new ForbiddenException('Backup history requires warehouse manager or super admin.');
    }
  }

  async createManual(user: AuthPrincipal, dto: CreateBackupDto) {
    this.assertEnabled();
    if (user.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can create backups.');
    }
    if (this.operations.isBusy()) {
      throw new BadRequestException('A backup operation is already running.');
    }

    const resolvedPolicy = await this.storagePolicy.resolveForSchedule(dto.storagePolicy ?? null);
    const job = await this.manualGate.createPendingManualJob({
      triggeredByUserId: user.id,
      label: dto.label?.trim() || null,
      storagePolicy: resolvedPolicy,
    });

    this.runner.enqueueManual(job.id, user);

    return {
      jobId: job.id,
      ...this.toSummary({
        ...job,
        triggeredBy:
          job.triggeredBy ?? {
            id: user.id,
            email: user.email ?? user.id,
            fullName: '',
          },
      }),
    };
  }

  async syncDrive(user: AuthPrincipal, jobId: string) {
    this.assertEnabled();
    if (user.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can sync backups to Google Drive.');
    }

    const job = await this.prisma.backupJob.findUnique({ where: { id: jobId } });
    if (!job) throw new NotFoundException('Backup job not found.');
    if (job.status !== BackupJobStatus.completed) {
      throw new BadRequestException('Only completed backups can be synced to Google Drive.');
    }
    if (!this.storagePolicy.shouldSyncToDrive(job.storagePolicy)) {
      throw new BadRequestException('This backup uses a local-only storage policy.');
    }

    await this.driveSync.syncJob(jobId, user);
    const updated = await this.prisma.backupJob.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        gdriveSyncStatus: true,
        gdriveFileId: true,
        gdriveSyncedAt: true,
        gdriveSyncError: true,
        gdriveSyncAttempts: true,
        gdriveNextRetryAt: true,
      },
    });

    return updated;
  }

  async list(user: AuthPrincipal, query: ListBackupsQueryDto) {
    this.assertCanRead(user);
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    const where = this.buildHistoryListWhere(query);

    const [items, total] = await Promise.all([
      this.prisma.backupJob.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
        include: {
          triggeredBy: { select: { id: true, email: true, fullName: true } },
        },
      }),
      this.prisma.backupJob.count({ where }),
    ]);

    const summaries = await Promise.all(items.map((row) => this.toSummaryAsync(row)));
    return {
      items: summaries,
      total,
      limit,
      offset,
    };
  }

  private buildHistoryListWhere(query: ListBackupsQueryDto): Prisma.BackupJobWhereInput {
    const where: Prisma.BackupJobWhereInput = {
      type: query.type ? query.type : { in: BACKUP_HISTORY_JOB_TYPES },
    };

    if (query.status) {
      where.status = query.status;
    }

    const search = query.search?.trim();
    if (search) {
      const or: Prisma.BackupJobWhereInput[] = [
        { label: { contains: search, mode: 'insensitive' } },
        { triggeredBy: { email: { contains: search, mode: 'insensitive' } } },
        { triggeredBy: { fullName: { contains: search, mode: 'insensitive' } } },
      ];
      if (/^[0-9a-f-]{36}$/i.test(search)) {
        or.unshift({ id: search });
      }
      where.OR = or;
    }

    return where;
  }

  async findById(user: AuthPrincipal, id: string) {
    this.assertCanRead(user);
    const job = await this.prisma.backupJob.findUnique({
      where: { id },
      include: {
        triggeredBy: { select: { id: true, email: true, fullName: true } },
      },
    });
    if (!job) throw new NotFoundException('Backup job not found.');
    const summary = await this.toSummaryAsync(job);
    return {
      ...this.toDetail(job),
      downloadable: summary.downloadable,
    };
  }

  async getStatus(user: AuthPrincipal, id: string) {
    this.assertCanRead(user);
    const job = await this.prisma.backupJob.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        progressPercent: true,
        bytesWritten: true,
        errorMessage: true,
        startedAt: true,
        completedAt: true,
      },
    });
    if (!job) throw new NotFoundException('Backup job not found.');
    return {
      id: job.id,
      status: job.status,
      progressPercent: job.progressPercent,
      bytesWritten: Number(job.bytesWritten),
      errorMessage: job.errorMessage,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
    };
  }

  async issueDownload(user: AuthPrincipal, id: string) {
    this.assertEnabled();
    if (user.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can download backups.');
    }

    const job = await this.prisma.backupJob.findUnique({ where: { id } });
    await this.assertDownloadableJob(job);

    const { token, expiresAt, expiresInSec } = this.downloadTokens.issue(id, user.id);
    const downloadUrl = this.downloadTokens.buildDownloadUrl(id, token);

    return {
      backupId: id,
      token,
      downloadUrl,
      expiresAt,
      expiresInSec,
    };
  }

  getActiveOperation() {
    return {
      busy: this.operations.isBusy(),
      activeJobId: this.operations.getActiveJobId(),
      maintenance: this.maintenance.isActive(),
      maintenanceReason: this.maintenance.getReason(),
    };
  }

  async uploadBackup(user: AuthPrincipal, file: UploadedBackupFile) {
    this.assertEnabled();
    if (user.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can upload backups.');
    }
    if (!file?.path) {
      throw new BadRequestException('Backup file is required.');
    }
    if (!file.originalname.toLowerCase().endsWith('.dump')) {
      throw new BadRequestException('Only PostgreSQL custom dump files (.dump) are accepted.');
    }
    if (file.size > this.backupConfig.maxUploadBytes) {
      throw new BadRequestException('Uploaded file exceeds maximum allowed size.');
    }

    const resolvedPolicy = await this.storagePolicy.resolveDefault();

    const job = await this.prisma.backupJob.create({
      data: {
        type: BackupJobType.upload,
        status: BackupJobStatus.running,
        label: file.originalname,
        triggeredByUserId: user.id,
        storagePolicy: resolvedPolicy,
        startedAt: new Date(),
        progressPercent: 10,
      },
    });

    try {
      await this.storage.ensureJobDir(job.id);
      const artifactPath = this.storage.jobDirectory(job.id);
      const dumpFilename = `${job.id}.dump`;
      const dumpPath = this.storage.dumpPath(job.id);

      await copyFile(file.path, dumpPath);
      await unlink(file.path).catch(() => undefined);

      const validation = await this.pg.validateDumpFile(dumpPath);
      if (!validation.valid) {
        throw new BadRequestException(validation.error ?? 'Invalid backup file.');
      }

      const sizeBytes = await this.storage.fileSize(dumpPath);
      const checksumSha256 = await this.storage.sha256File(dumpPath);
      const manifest: BackupManifest = {
        backupId: job.id,
        type: BackupJobType.upload,
        label: file.originalname,
        environmentId: this.backupConfig.environmentId,
        dbName: this.pg.parseDbName(this.pg.getDatabaseUrl()),
        pgVersion: await this.pg.queryPgVersion(),
        schemaMigration: await this.pg.latestMigrationName(),
        sizeBytes,
        checksumSha256,
        dumpFilename,
        createdAt: new Date().toISOString(),
        createdByUserId: user.id,
        createdByEmail: user.email ?? `user-${user.id}`,
      };

      await this.storage.writeManifest(job.id, manifest);

      await this.prisma.backupJob.update({
        where: { id: job.id },
        data: {
          status: BackupJobStatus.completed,
          progressPercent: 100,
          artifactPath,
          dumpFilename,
          bytesWritten: BigInt(sizeBytes),
          manifest: manifest as unknown as Prisma.InputJsonValue,
          completedAt: new Date(),
        },
      });

      this.driveSync.enqueue(job.id, user);

      return {
        jobId: job.id,
        status: BackupJobStatus.completed,
        sizeBytes,
        checksumSha256,
        tocEntries: validation.tocEntries,
      };
    } catch (err) {
      await this.storage.removeJobArtifacts(job.id).catch(() => undefined);
      await this.prisma.backupJob.update({
        where: { id: job.id },
        data: {
          status: BackupJobStatus.failed,
          errorMessage: err instanceof Error ? err.message : String(err),
          completedAt: new Date(),
        },
      });
      throw err;
    }
  }

  async restoreBackup(user: AuthPrincipal, sourceBackupId: string, dto: RestoreBackupDto) {
    this.assertEnabled();
    if (user.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can restore backups.');
    }
    if (this.operations.isBusy()) {
      throw new BadRequestException('A backup operation is already running.');
    }

    const source = await this.prisma.backupJob.findUnique({ where: { id: sourceBackupId } });
    if (!source) throw new NotFoundException('Source backup not found.');
    if (source.status !== BackupJobStatus.completed) {
      throw new BadRequestException('Source backup must be completed before restore.');
    }
    if (source.type !== BackupJobType.manual && source.type !== BackupJobType.upload) {
      throw new BadRequestException('This backup type cannot be used as a restore source.');
    }

    const restoreJob = await this.prisma.backupJob.create({
      data: {
        type: BackupJobType.restore,
        status: BackupJobStatus.pending,
        label: `restore:${sourceBackupId}`,
        triggeredByUserId: user.id,
        parentJobId: sourceBackupId,
        progressPercent: 0,
      },
    });

    this.restoreRunner.enqueueRestore(
      restoreJob.id,
      sourceBackupId,
      user,
      dto.createPreSnapshot !== false,
    );

    return {
      restoreJobId: restoreJob.id,
      sourceBackupId,
      status: restoreJob.status,
    };
  }

  async factoryReset(user: AuthPrincipal, dto: FactoryResetDto) {
    this.assertEnabled();
    if (user.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can execute factory reset.');
    }
    if (!this.backupConfig.factoryResetEnabled) {
      throw new ForbiddenException('Factory reset is disabled on this environment.');
    }
    if (this.operations.isBusy()) {
      throw new BadRequestException('A backup operation is already running.');
    }

    const resetJob = await this.prisma.backupJob.create({
      data: {
        type: BackupJobType.factory_reset,
        status: BackupJobStatus.pending,
        label: 'factory-reset',
        triggeredByUserId: user.id,
        progressPercent: 0,
      },
    });

    this.factoryResetRunner.enqueueFactoryReset(
      resetJob.id,
      user,
      dto.createPreSnapshot !== false,
    );

    return {
      resetJobId: resetJob.id,
      status: resetJob.status,
    };
  }

  async streamDownload(
    user: AuthPrincipal,
    id: string,
    token: string,
  ): Promise<{ stream: Readable; filename: string; sizeBytes: number }> {
    this.assertEnabled();
    if (user.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can download backups.');
    }

    this.downloadTokens.verify(token, id, user.id);
    this.downloadTokens.consume(token);
    try {
      return await this.openDownloadStream(id);
    } catch (e) {
      this.downloadTokens.release(token);
      throw e;
    }
  }

  /**
   * Token-authenticated download (no JWT). The token is issued only to super_admin
   * via POST /download-url; we re-check the issuer is still an active super_admin.
   */
  async streamDownloadByToken(
    id: string,
    token: string,
  ): Promise<{ stream: Readable; filename: string; sizeBytes: number }> {
    this.assertEnabled();
    const { userId } = this.downloadTokens.assertValid(token, id);
    this.downloadTokens.consume(token);
    try {
      return await this.streamDownloadForIssuer(id, userId);
    } catch (e) {
      this.downloadTokens.release(token);
      throw e;
    }
  }

  private async streamDownloadForIssuer(
    id: string,
    userId: string,
  ): Promise<{ stream: Readable; filename: string; sizeBytes: number }> {
    const issuer = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, status: true },
    });
    if (!issuer || issuer.status !== UserStatus.active || issuer.role !== UserRole.super_admin) {
      throw new ForbiddenException('Only super admin can download backups.');
    }
    return this.openDownloadStream(id);
  }

  private async openDownloadStream(
    id: string,
  ): Promise<{ stream: Readable; filename: string; sizeBytes: number }> {
    const job = await this.prisma.backupJob.findUnique({ where: { id } });
    await this.assertDownloadableJob(job);

    const filePath = this.storage.resolveDumpPath(job!.artifactPath, job!.dumpFilename, id);
    const sizeBytes = await this.storage.fileSize(filePath);
    if (sizeBytes <= 0) {
      throw new NotFoundException('Backup dump file is missing on disk.');
    }

    const filename = job!.dumpFilename ?? `${id}.dump`;
    return {
      stream: createReadStream(filePath),
      filename,
      sizeBytes,
    };
  }

  private async assertDownloadableJob(
    job: {
      id: string;
      type: BackupJobType;
      status: BackupJobStatus;
      artifactPath: string | null;
      dumpFilename: string | null;
    } | null,
  ): Promise<void> {
    if (!job) throw new NotFoundException('Backup job not found.');
    if (job.status !== BackupJobStatus.completed) {
      throw new BadRequestException('Backup is not ready for download.');
    }
    if (!DOWNLOADABLE_BACKUP_TYPES.includes(job.type)) {
      throw new BadRequestException(
        `Backup type "${job.type}" does not have a downloadable dump file.`,
      );
    }

    const filePath = this.storage.resolveDumpPath(job.artifactPath, job.dumpFilename, job.id);
    const sizeBytes = await this.storage.fileSize(filePath);
    if (sizeBytes <= 0) {
      throw new NotFoundException('Backup dump file is missing on disk.');
    }
  }

  private toSummary(row: BackupJobRow) {
    const bytesWritten = Number(row.bytesWritten);
    const downloadable =
      row.status === BackupJobStatus.completed &&
      DOWNLOADABLE_BACKUP_TYPES.includes(row.type) &&
      !row.localArtifactPurged &&
      bytesWritten > 0;
    return {
      id: row.id,
      type: row.type,
      status: row.status,
      label: row.label,
      progressPercent: row.progressPercent,
      bytesWritten,
      createdAt: row.createdAt,
      completedAt: row.completedAt,
      triggeredBy: row.triggeredBy,
      manifest: row.manifest,
      storagePolicy: row.storagePolicy,
      gdriveSyncStatus: row.gdriveSyncStatus,
      gdriveSyncedAt: row.gdriveSyncedAt,
      downloadable,
    };
  }

  private async toSummaryAsync(row: BackupJobRow) {
    const summary = this.toSummary(row);
    if (!summary.downloadable) return summary;
    try {
      const filePath = this.storage.resolveDumpPath(
        row.artifactPath ?? null,
        row.dumpFilename,
        row.id,
      );
      const sizeBytes = await this.storage.fileSize(filePath);
      return { ...summary, downloadable: sizeBytes > 0 };
    } catch {
      return { ...summary, downloadable: false };
    }
  }

  private toDetail(row: BackupJobRow) {
    return {
      ...this.toSummary(row),
      dumpFilename: row.dumpFilename,
      errorMessage: row.errorMessage,
      startedAt: row.startedAt,
      gdriveFileId: row.gdriveFileId,
      gdriveSyncError: row.gdriveSyncError,
      gdriveSyncAttempts: row.gdriveSyncAttempts,
      gdriveNextRetryAt: row.gdriveNextRetryAt,
    };
  }
}

export type UploadedBackupFile = {
  path: string;
  originalname: string;
  size: number;
};

type BackupJobRow = {
  id: string;
  type: BackupJobType;
  status: BackupJobStatus;
  label: string | null;
  progressPercent: number;
  bytesWritten: bigint;
  manifest: unknown;
  dumpFilename: string | null;
  artifactPath?: string | null;
  localArtifactPurged?: boolean;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  triggeredBy: { id: string; email: string; fullName: string };
  storagePolicy: string | null;
  gdriveSyncStatus: string | null;
  gdriveSyncedAt: Date | null;
  gdriveFileId: string | null;
  gdriveSyncError: string | null;
  gdriveSyncAttempts: number;
  gdriveNextRetryAt: Date | null;
};
