/**
 * Daily backups with a Google Drive copy: the server cleanup and the Drive cleanup must work together.
 *
 * The real problem (production, 2026-12): the server cleanup (05:15) deleted a backup's record together
 * with its local file. The Drive cleanup (05:30) works only from records, so the Drive copy of that
 * backup was never deleted (Drive fills up, about 13 GB a year) and it vanished from the Backups page,
 * although it was the only copy left.
 */
import {
  BackupDriveSyncStatus,
  BackupJobStatus,
  BackupJobType,
  BackupStorageDestination,
  BackupStoragePolicy,
} from '@prisma/client';

import { BackupDriveRetentionService } from './backup-drive-retention.service';
import { BackupDriveService } from './backup-drive.service';
import { BackupRetentionService } from './backup-retention.service';

const filesUpdate = jest.fn().mockResolvedValue({});
const filesDelete = jest.fn().mockResolvedValue({});
jest.mock('googleapis', () => ({
  google: {
    auth: { OAuth2: jest.fn().mockImplementation(() => ({ setCredentials: jest.fn() })) },
    drive: jest.fn(() => ({ files: { update: filesUpdate, delete: filesDelete } })),
  },
}));

const DAY = 86_400_000;
const principal = { id: 'user-1', email: 'ops@example.com' } as never;

function job(id: string, daysAgo: number, extra: Record<string, unknown> = {}) {
  const completedAt = new Date(Date.now() - daysAgo * DAY);
  return {
    id,
    type: BackupJobType.scheduled,
    status: BackupJobStatus.completed,
    label: null,
    backupSchedule: null,
    completedAt,
    createdAt: completedAt,
    bytesWritten: 1000n,
    dumpFilename: `${id}.dump`,
    artifactPath: `/app/backups/${id}`,
    localArtifactPurged: false,
    storagePolicy: BackupStoragePolicy.local_only,
    gdriveFileId: null as string | null,
    gdriveSyncStatus: null as BackupDriveSyncStatus | null,
    gdriveSyncedAt: null as Date | null,
    parentJobId: null,
    manifest: null,
    ...extra,
  };
}

function prismaWith(jobs: ReturnType<typeof job>[]) {
  return {
    backupJob: {
      findMany: jest.fn(async (args: { where?: any }) => {
        const where = args?.where ?? {};
        if (where.status?.in) return []; // no backup or restore running
        if (where.id?.in) return jobs.filter((j) => where.id.in.includes(j.id));
        return jobs.filter((j) => {
          if (where.localArtifactPurged === false && j.localArtifactPurged) return false;
          if (where.gdriveSyncStatus && j.gdriveSyncStatus !== where.gdriveSyncStatus) return false;
          if (where.gdriveFileId?.not === null && !j.gdriveFileId) return false;
          return true;
        });
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => jobs.find((j) => j.id === where.id) ?? null),
      delete: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
    },
  };
}

const audit = {
  log: jest.fn().mockResolvedValue(undefined),
  fromPrincipal: jest.fn((_p: unknown, entry: unknown) => entry),
};
const operations = { getActiveJobId: jest.fn().mockReturnValue(null) };

function localCleanup(prisma: ReturnType<typeof prismaWith>) {
  const storage = {
    removeJobDirectory: jest.fn().mockResolvedValue(1000),
    jobArtifactBytes: jest.fn().mockResolvedValue(1000),
  };
  const config = { keepLastDaily: 1, keepLastWeekly: 1, keepLastMonthly: 1, preSnapshotProtectDays: 7, retentionCleanupEnabled: true };
  const service = new BackupRetentionService(prisma as never, config as never, storage as never, operations as never, audit as never);
  return { service, storage };
}

function driveCleanup(prisma: ReturnType<typeof prismaWith>) {
  const drive = { deleteFile: jest.fn().mockResolvedValue(undefined) };
  const integration = { getRefreshToken: jest.fn().mockResolvedValue('refresh-token') };
  const config = { gdriveKeepLastDaily: 1, gdriveKeepLastWeekly: 1, gdriveKeepLastMonthly: 1, gdriveRetentionCleanupEnabled: true };
  const service = new BackupDriveRetentionService(prisma as never, config as never, integration as never, drive as never, operations as never, audit as never);
  return { service, drive };
}

const synced = (fileId: string) => ({
  storagePolicy: BackupStoragePolicy.local_and_drive,
  gdriveFileId: fileId,
  gdriveSyncStatus: BackupDriveSyncStatus.synced,
  gdriveSyncedAt: new Date(),
});

describe('Server cleanup keeps the record of a backup that still has a Drive copy', () => {
  beforeEach(() => jest.clearAllMocks());

  it('B1 an expired backup with a Drive copy: the local file is removed, the record stays and is marked "local file removed"', async () => {
    const jobs = [job('newest', 1), job('old-with-drive', 10, synced('drive-file-old'))];
    const prisma = prismaWith(jobs);
    const { service, storage } = localCleanup(prisma);

    const result = await service.executeCleanup(principal);

    expect(result.deletedJobIds).toEqual(['old-with-drive']);
    expect(storage.removeJobDirectory).toHaveBeenCalledWith('old-with-drive');
    expect(prisma.backupJob.delete).not.toHaveBeenCalled();
    expect(prisma.backupJob.update).toHaveBeenCalledWith({
      where: { id: 'old-with-drive' },
      data: expect.objectContaining({
        localArtifactPurged: true,
        artifactPath: null,
        dumpFilename: null,
        storageDestination: BackupStorageDestination.google_drive,
      }),
    });
  });

  it('B2 an expired backup with no Drive copy is removed completely, as before', async () => {
    const jobs = [job('newest', 1), job('old-local-only', 10)];
    const prisma = prismaWith(jobs);
    const { service, storage } = localCleanup(prisma);

    await service.executeCleanup(principal);

    expect(storage.removeJobDirectory).toHaveBeenCalledWith('old-local-only');
    expect(prisma.backupJob.delete).toHaveBeenCalledWith({ where: { id: 'old-local-only' } });
  });

  it.each([
    ['waiting for its upload', BackupDriveSyncStatus.pending, null],
    ['failed with a retry scheduled', BackupDriveSyncStatus.failed, new Date(Date.now() + 60_000)],
  ])(
    'B3 the local file of a backup whose Drive upload is still under way (%s) is never removed: it is the only copy',
    async (_label, status, nextRetryAt) => {
      const jobs = [
        job('newest', 1),
        job('old-upload-not-done', 10, {
          storagePolicy: BackupStoragePolicy.local_and_drive,
          gdriveSyncStatus: status,
          gdriveNextRetryAt: nextRetryAt,
        }),
      ];
      const prisma = prismaWith(jobs);
      const { service, storage } = localCleanup(prisma);

      const result = await service.executeCleanup(principal);

      expect(result.deletedJobIds).toEqual([]);
      expect(storage.removeJobDirectory).not.toHaveBeenCalled();
      expect(prisma.backupJob.delete).not.toHaveBeenCalled();
      expect(result.protected.find((p) => p.jobId === 'old-upload-not-done')?.reasons).toContain('drive_upload_pending');
    },
  );

  it.each([
    ['never queued (Drive was not connected)', null, null],
    ['given up after every retry', BackupDriveSyncStatus.failed, null],
  ])(
    'B3b a backup whose upload is not under way (%s) is cleaned like a server-only backup, so the disk never fills',
    async (_label, status, nextRetryAt) => {
      const jobs = [
        job('newest', 1),
        job('old', 10, { storagePolicy: BackupStoragePolicy.local_and_drive, gdriveSyncStatus: status, gdriveNextRetryAt: nextRetryAt }),
      ];
      const prisma = prismaWith(jobs);
      const { service, storage } = localCleanup(prisma);

      await service.executeCleanup(principal);

      expect(storage.removeJobDirectory).toHaveBeenCalledWith('old');
      expect(prisma.backupJob.delete).toHaveBeenCalledWith({ where: { id: 'old' } });
    },
  );

  it('B4 the preview says the same and changes nothing', async () => {
    const jobs = [job('newest', 1), job('old-with-drive', 10, synced('f1'))];
    const prisma = prismaWith(jobs);
    const { service, storage } = localCleanup(prisma);

    const result = await service.previewCleanup();

    expect(result.deletedJobIds).toEqual(['old-with-drive']);
    expect(storage.removeJobDirectory).not.toHaveBeenCalled();
    expect(prisma.backupJob.update).not.toHaveBeenCalled();
    expect(prisma.backupJob.delete).not.toHaveBeenCalled();
  });
});

describe('Drive cleanup finishes what the server cleanup left', () => {
  beforeEach(() => jest.clearAllMocks());

  it('B5 an expired Drive copy whose local file is already removed: the Drive copy goes and then the record', async () => {
    const jobs = [
      job('newest', 1, synced('drive-new')),
      job('old', 20, { ...synced('drive-old'), localArtifactPurged: true, artifactPath: null, dumpFilename: null }),
    ];
    const prisma = prismaWith(jobs);
    const { service, drive } = driveCleanup(prisma);

    const result = await service.executeCleanup(principal);

    expect(drive.deleteFile).toHaveBeenCalledWith('refresh-token', 'drive-old');
    expect(prisma.backupJob.delete).toHaveBeenCalledWith({ where: { id: 'old' } });
    expect(result.deletedJobIds).toEqual(['old']);
  });

  it('B6 an expired Drive copy whose local file is still on the server: only the Drive copy goes, the record stays', async () => {
    const jobs = [job('newest', 1, synced('drive-new')), job('old', 20, synced('drive-old'))];
    const prisma = prismaWith(jobs);
    const { service, drive } = driveCleanup(prisma);

    const result = await service.executeCleanup(principal);

    expect(drive.deleteFile).toHaveBeenCalledWith('refresh-token', 'drive-old');
    expect(prisma.backupJob.delete).not.toHaveBeenCalled();
    expect(prisma.backupJob.update).toHaveBeenCalledWith({
      where: { id: 'old' },
      data: expect.objectContaining({ gdriveFileId: null, storageDestination: BackupStorageDestination.local }),
    });
    expect(result.deletedJobIds).toEqual([]);
  });

  it('B7 the preview counts the record that will go', async () => {
    const jobs = [
      job('newest', 1, synced('drive-new')),
      job('old', 20, { ...synced('drive-old'), localArtifactPurged: true }),
    ];
    const prisma = prismaWith(jobs);
    const { service, drive } = driveCleanup(prisma);

    const result = await service.previewCleanup();

    expect(result.deletedJobIds).toEqual(['old']);
    expect(drive.deleteFile).not.toHaveBeenCalled();
  });
});

describe('Removing a Drive copy moves it to the Drive trash', () => {
  beforeEach(() => jest.clearAllMocks());

  it('B8 the file is trashed (recoverable for 30 days), never deleted for good', async () => {
    const config = {
      gdriveClientId: 'id',
      gdriveClientSecret: 'secret',
      gdriveRedirectUri: 'https://example.com/cb',
      gdriveConfigured: () => true,
    };
    const service = new BackupDriveService(config as never);

    await service.deleteFile('refresh-token', 'file-1');

    expect(filesUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: 'file-1', requestBody: { trashed: true } }),
    );
    expect(filesDelete).not.toHaveBeenCalled();
  });
});
