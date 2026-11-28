import { BadRequestException } from '@nestjs/common';

import { assertAvatarUpload, MAX_AVATAR_BYTES, sniffRasterImageType } from './image-upload.util';

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)]);

describe('assertAvatarUpload', () => {
  it('accepts png/jpeg/webp', () => {
    expect(assertAvatarUpload({ buffer: png, mimetype: 'image/png' })).toBeTruthy();
    expect(assertAvatarUpload({ buffer: jpg, mimetype: 'image/jpeg' })).toBeTruthy();
    expect(assertAvatarUpload({ buffer: jpg, mimetype: 'image/jpg' })).toBeTruthy();
    expect(assertAvatarUpload({ buffer: webp, mimetype: 'image/webp' })).toBeTruthy();
  });
  it('rejects svg and other image/* types', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
    expect(() => assertAvatarUpload({ buffer: svg, mimetype: 'image/svg+xml' })).toThrow(BadRequestException);
    expect(() => assertAvatarUpload({ buffer: png, mimetype: 'image/gif' })).toThrow(BadRequestException);
    expect(() => assertAvatarUpload({ buffer: png, mimetype: 'image/tiff' })).toThrow(BadRequestException);
  });
  it('rejects spoofed mimetype (svg content labelled image/png)', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(() => assertAvatarUpload({ buffer: svg, mimetype: 'image/png' })).toThrow(BadRequestException);
    expect(sniffRasterImageType(svg)).toBeNull();
  });
  it('rejects empty and oversized files', () => {
    expect(() => assertAvatarUpload(undefined)).toThrow(BadRequestException);
    expect(() => assertAvatarUpload({ buffer: Buffer.concat([png, Buffer.alloc(MAX_AVATAR_BYTES)]), mimetype: 'image/png' })).toThrow(BadRequestException);
  });
});
