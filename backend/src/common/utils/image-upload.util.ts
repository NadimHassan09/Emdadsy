import { BadRequestException } from '@nestjs/common';

/** Raster formats accepted for avatars. SVG and other `image/*` types are rejected. */
export const ALLOWED_AVATAR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'] as const;
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

type UploadedLike = { buffer?: Buffer; mimetype?: string; size?: number };

/** Detect the real image type from magic bytes (never trust the client mimetype alone). */
export function sniffRasterImageType(buf: Buffer): 'png' | 'jpeg' | 'webp' | null {
  if (!buf || buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'webp';
  }
  return null;
}

/** Validate an avatar upload: png/jpg/jpeg/webp only (mimetype AND content), size-limited. */
export function assertAvatarUpload<T extends UploadedLike>(file?: T): T {
  if (!file?.buffer?.length) {
    throw new BadRequestException('Please choose an image file to upload.');
  }
  const mime = (file.mimetype ?? '').toLowerCase();
  if (!(ALLOWED_AVATAR_MIME_TYPES as readonly string[]).includes(mime)) {
    throw new BadRequestException('Only PNG, JPG or WebP images are allowed.');
  }
  if (file.buffer.length > MAX_AVATAR_BYTES) {
    throw new BadRequestException('Image is too large (max 5 MB).');
  }
  if (!sniffRasterImageType(file.buffer)) {
    throw new BadRequestException('File content is not a valid PNG, JPG or WebP image.');
  }
  return file;
}
