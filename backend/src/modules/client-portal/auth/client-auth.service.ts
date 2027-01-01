import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole, UserStatus } from '@prisma/client';

import { canSignInToClientPortal } from '../../../common/auth/client-portal-account-access';
import type { Request, Response } from 'express';

import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { PasswordService } from '../../../common/crypto/password.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { LoginBruteForceService } from '../../../common/security/login-brute-force.service';
import { getClientIp } from '../../../common/security/request-ip.util';
import { ImageProcessingService } from '../../media/image-processing.service';
import { MediaStorageService } from '../../media/media-storage.service';
import { toAvatarPublicUrl } from '../../media/avatar-url';
import { ClientChangePasswordDto } from './dto/client-change-password.dto';
import { ClientLoginDto } from './dto/client-login.dto';
import { ClientUpdateProfileDto } from './dto/client-update-profile.dto';
import type { JwtClientAccessPayload } from './strategies/jwt-client.strategy';

const CLIENT_ROLES: UserRole[] = [UserRole.client_admin, UserRole.client_staff];

@Injectable()
export class ClientAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly password: PasswordService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly loginBruteForce: LoginBruteForceService,
    private readonly images: ImageProcessingService,
    private readonly storage: MediaStorageService,
  ) {}

  async login(dto: ClientLoginDto, req?: Request, res?: Response) {
    const ip = getClientIp(req);
    this.loginBruteForce.assertAllowed('client', ip);
    const attemptCtx = {
      ipAddress: ip,
      email: dto.email,
      userAgent: req?.headers['user-agent'] ?? null,
    };

    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        role: true,
        status: true,
        companyId: true,
        fullName: true,
        avatarPath: true,
        whatsNewSeen: true,
      },
    });

    if (!user || user.status !== UserStatus.active) {
      this.loginBruteForce.recordFailure('client', attemptCtx);
      throw new UnauthorizedException('Invalid email or password.');
    }

    if (user.companyId === null || !CLIENT_ROLES.includes(user.role)) {
      this.loginBruteForce.recordFailure('client', attemptCtx);
      throw new ForbiddenException(
        'This portal is only for client users. Internal staff must use the WMS application.',
      );
    }

    const valid = await this.password.verify(dto.password, user.passwordHash);
    if (!valid) {
      this.loginBruteForce.recordFailure('client', attemptCtx);
      throw new UnauthorizedException('Invalid email or password.');
    }

    const company = await this.prisma.company.findUnique({
      where: { id: user.companyId },
      select: { status: true, name: true },
    });
    // FIN-0215: a suspended company signs in read only.
    if (!company || !canSignInToClientPortal(company.status)) {
      throw new ForbiddenException(
        'Your account is currently inactive. Please contact support for assistance.',
      );
    }

    if (this.password.isLegacyScrypt(user.passwordHash)) {
      const passwordHash = await this.password.hash(dto.password);
      await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
    }

    const now = new Date();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: now, lastActivityAt: now },
    });

    const expiresIn = dto.rememberMe
      ? '30d'
      : this.config.get<string>('CLIENT_JWT_EXPIRES_IN') ??
        this.config.get<string>('JWT_EXPIRES_IN') ??
        '8h';
    const maxAgeMs = this.expiresInToMs(expiresIn);
    const payload: JwtClientAccessPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      companyId: user.companyId,
      typ: 'client',
    };
    const access_token = await this.jwt.signAsync(payload, {
      expiresIn: Math.max(60, Math.floor(maxAgeMs / 1000)),
    });

    if (res) {
      res.cookie('client_access_token', access_token, {
        httpOnly: true,
        secure: this.config.get<string>('NODE_ENV') === 'production',
        sameSite: 'lax',
        maxAge: maxAgeMs,
        path: '/',
      });
    }

    this.loginBruteForce.recordSuccess('client', ip);

    return {
      access_token,
      token_type: 'Bearer' as const,
      expires_in: Math.floor(maxAgeMs / 1000),
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        companyId: user.companyId,
        companyName: company?.name ?? null,
        avatarUrl: toAvatarPublicUrl(user.avatarPath),
        whatsNewSeen: user.whatsNewSeen ?? null,
      },
    };
  }

  async getMe(user: ClientPrincipal): Promise<ClientPrincipal & { avatarUrl: string | null; googleLinked: boolean; googleEmail: string | null; whatsNewSeen: string | null }> {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        companyId: true,
        avatarPath: true,
        googleSub: true,
        googleEmail: true,
        whatsNewSeen: true,
        company: { select: { name: true } },
      },
    });
    if (!row || row.companyId === null || !CLIENT_ROLES.includes(row.role)) {
      throw new UnauthorizedException('Session is no longer valid.');
    }
    return {
      id: row.id,
      email: row.email,
      fullName: row.fullName,
      role: row.role as ClientPrincipal['role'],
      companyId: row.companyId,
      companyName: row.company?.name ?? '',
      avatarUrl: toAvatarPublicUrl(row.avatarPath),
      googleLinked: Boolean(row.googleSub),
      googleEmail: row.googleEmail ?? null,
      whatsNewSeen: row.whatsNewSeen ?? null,
    };
  }

  /** D-190: the account closed this guide (client-frontend/src/data/shop-guide.ts), so it is not shown to it again on any device. */
  async markWhatsNewSeen(user: ClientPrincipal, guideId: string): Promise<void> {
    await this.prisma.user.update({ where: { id: user.id }, data: { whatsNewSeen: guideId }, select: { id: true } });
  }

  async uploadAvatar(user: ClientPrincipal, file: Express.Multer.File) {
    const compressed = await this.images.compress(file.buffer, file.mimetype, 'avatar');
    const existing = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { avatarPath: true },
    });
    const saved = await this.storage.write('avatars', user.id, compressed);
    await this.storage.remove(existing?.avatarPath ?? null);
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { avatarPath: saved.relativePath },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        companyId: true,
        avatarPath: true,
        company: { select: { name: true } },
      },
    });
    const mapped = {
      id: updated.id,
      email: updated.email,
      fullName: updated.fullName,
      role: updated.role as ClientPrincipal['role'],
      companyId: updated.companyId!,
      companyName: updated.company?.name ?? '',
      avatarUrl: toAvatarPublicUrl(updated.avatarPath),
    };
    return {
      avatarUrl: mapped.avatarUrl!,
      user: mapped,
    };
  }

  async deleteAvatar(user: ClientPrincipal): Promise<void> {
    const existing = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { avatarPath: true },
    });
    await this.storage.remove(existing?.avatarPath ?? null);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { avatarPath: null },
    });
  }

  /** Self-service profile update (display name only). */
  async updateProfile(user: ClientPrincipal, dto: ClientUpdateProfileDto) {
    const fullName = dto.fullName.trim();
    if (!fullName) {
      throw new BadRequestException('Full name is required.');
    }
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { fullName },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        companyId: true,
        avatarPath: true,
        company: { select: { name: true } },
      },
    });
    if (!updated.companyId || !CLIENT_ROLES.includes(updated.role)) {
      throw new UnauthorizedException('Session is no longer valid.');
    }
    return {
      id: updated.id,
      email: updated.email,
      fullName: updated.fullName,
      role: updated.role as ClientPrincipal['role'],
      companyId: updated.companyId,
      companyName: updated.company?.name ?? '',
      avatarUrl: toAvatarPublicUrl(updated.avatarPath),
    };
  }

  /**
   * Self-service password change for client portal users.
   * Uses 400 (not 401) for wrong current password so the client API interceptor
   * does not clear the session.
   */
  async changePassword(user: ClientPrincipal, dto: ClientChangePasswordDto) {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        passwordHash: true,
        status: true,
        companyId: true,
        role: true,
      },
    });
    if (!row || row.status !== UserStatus.active) {
      throw new UnauthorizedException('Session is no longer valid.');
    }
    if (row.companyId === null || !CLIENT_ROLES.includes(row.role)) {
      throw new ForbiddenException('This portal is only for client users.');
    }

    const valid = await this.password.verify(dto.currentPassword, row.passwordHash);
    if (!valid) {
      throw new BadRequestException('Current password is incorrect.');
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('New password must be different from the current password.');
    }

    const passwordHash = await this.password.hash(dto.newPassword);
    await this.prisma.user.update({
      where: { id: row.id },
      data: { passwordHash },
    });

    return { changed: true as const };
  }

  private expiresInToMs(expiresIn: string): number {
    const t = expiresIn.trim().toLowerCase();
    const m = /^(\d+)(s|m|h|d)?$/.exec(t);
    if (!m) return 8 * 60 * 60 * 1000;
    const n = parseInt(m[1], 10);
    const u = m[2] ?? 's';
    const mult = u === 'd' ? 86400e3 : u === 'h' ? 3600e3 : u === 'm' ? 60e3 : 1000;
    return n * mult;
  }
}
