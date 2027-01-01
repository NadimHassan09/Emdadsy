import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Query,
  Redirect,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { assertAvatarUpload, MAX_AVATAR_BYTES } from '../../../common/utils/image-upload.util';
import { FileInterceptor } from '@nestjs/platform-express';
import { SkipThrottle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';

import { Public } from '../../../common/auth/public.decorator';
import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { PasswordResetService } from '../../../common/password-reset/password-reset.service';
import { WhatsNewSeenDto } from '../../auth/dto/whats-new-seen.dto';
import { ClientUser } from './client-user.decorator';
import { ClientAuthService } from './client-auth.service';
import { ClientGoogleSignInService } from './client-google-sign-in.service';
import { ClientChangePasswordDto } from './dto/client-change-password.dto';
import { ClientLoginDto } from './dto/client-login.dto';
import { ClientRequestPasswordResetDto } from './dto/client-request-password-reset.dto';
import { ClientResetPasswordDto } from './dto/client-reset-password.dto';
import { ClientUpdateProfileDto } from './dto/client-update-profile.dto';
import { JwtClientAuthGuard } from './jwt-client-auth.guard';



/**
 * Client portal auth (separate JWT from internal WMS).
 *
 * - `POST /api/client/auth/login` — client_admin / client_staff only.
 * - `GET /api/client/auth/me` — current client + company (scoped to their tenant).
 * - `POST /api/client/auth/logout` — clears HttpOnly cookie.
 */
@Controller('client/auth')
export class ClientAuthController {
  constructor(
    private readonly auth: ClientAuthService,
    private readonly passwordReset: PasswordResetService,
    private readonly googleSignIn: ClientGoogleSignInService,
  ) {}

  @Public()
  @SkipThrottle()
  @Post('login')
  @HttpCode(200)
  login(
    @Body() dto: ClientLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.login(dto, req, res);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('client_access_token', {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
    });
  }

  @Public()
  @Get('me')
  @UseGuards(JwtClientAuthGuard)
  me(@ClientUser() user: ClientPrincipal) {
    return this.auth.getMe(user);
  }

  @Public()
  @Post('whats-new-seen')
  @HttpCode(204)
  @UseGuards(JwtClientAuthGuard)
  markWhatsNewSeen(@ClientUser() user: ClientPrincipal, @Body() dto: WhatsNewSeenDto) {
    return this.auth.markWhatsNewSeen(user, dto.id);
  }

  @Public()
  @Post('avatar')
  @UseGuards(JwtClientAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_AVATAR_BYTES },
    }),
  )
  uploadAvatar(
    @ClientUser() user: ClientPrincipal,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.auth.uploadAvatar(user, assertAvatarUpload(file));
  }

  @Public()
  @Delete('avatar')
  @HttpCode(204)
  @UseGuards(JwtClientAuthGuard)
  deleteAvatar(@ClientUser() user: ClientPrincipal) {
    return this.auth.deleteAvatar(user);
  }

  @Public()
  @Patch('profile')
  @UseGuards(JwtClientAuthGuard)
  updateProfile(@ClientUser() user: ClientPrincipal, @Body() dto: ClientUpdateProfileDto) {
    return this.auth.updateProfile(user, dto);
  }

  @Public()
  @Post('change-password')
  @HttpCode(200)
  @UseGuards(JwtClientAuthGuard)
  changePassword(@ClientUser() user: ClientPrincipal, @Body() dto: ClientChangePasswordDto) {
    return this.auth.changePassword(user, dto);
  }

  @Public()
  @Post('request-reset')
  @HttpCode(200)
  async requestPasswordReset(@Body() dto: ClientRequestPasswordResetDto) {
    await this.passwordReset.requestReset(dto.email);
    return { message: 'If an account with that email exists, a reset code has been sent.' };
  }

  @Public()
  @Post('reset-password')
  @HttpCode(200)
  async resetPassword(@Body() dto: ClientResetPasswordDto) {
    await this.passwordReset.resetPassword(dto.email, dto.code, dto.newPassword);
    return { message: 'Password updated successfully.' };
  }

  // ── Google Sign-In ────────────────────────────────────────────────────────

  @Public()
  @Get('google/status')
  googleStatus() {
    return this.googleSignIn.getStatus();
  }

  @Public()
  @Get('google/login')
  googleLogin(@Query('rememberMe') rememberMe: string, @Res() res: import('express').Response) {
    const url = this.googleSignIn.buildLoginUrl({ rememberMe: rememberMe === '1' || rememberMe === 'true' });
    res.redirect(url);
  }

  @Public()
  @Get('google/callback')
  async googleCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Res() res: import('express').Response,
  ) {
    await this.googleSignIn.handleCallback(code, state, error, res);
  }

  @Public()
  @Get('google/link')
  @UseGuards(JwtClientAuthGuard)
  async googleLink(@ClientUser() user: ClientPrincipal, @Res() res: import('express').Response) {
    const url = await this.googleSignIn.linkGoogle(user.id);
    res.redirect(url);
  }

  @Public()
  @Get('google/link-callback')
  async googleLinkCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Res() res: import('express').Response,
  ) {
    await this.googleSignIn.handleLinkCallback(code, state, error, res);
  }

  @Post('google/unlink')
  @HttpCode(200)
  @UseGuards(JwtClientAuthGuard)
  unlinkGoogle(@ClientUser() user: ClientPrincipal) {
    return this.googleSignIn.unlink(user.id);
  }
}
