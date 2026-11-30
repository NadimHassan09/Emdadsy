/**
 * Camera settings for scanning. Without a resolution the browser usually opens 640×480, so a
 * 24 mm waybill QR only had enough pixels when the phone was very close (M2-06).
 */
export type Facing = 'environment' | 'user';

/**
 * `standard` = 1080p: the 24 mm waybill QR reads at 35 cm and frames decode fast for batches.
 * `fine` = 4K for thin product barcodes (bars ~0.25 mm on the app's label): 1080p reads them only
 * at ~15 cm, 4K up to ~30 cm. Phones that cannot give 4K fall back to their best size.
 */
export type CameraDetail = 'standard' | 'fine';

export function cameraConstraints(facing: Facing, detail: CameraDetail = 'standard'): MediaStreamConstraints {
  const fine = detail === 'fine';
  return {
    audio: false,
    video: {
      facingMode: { ideal: facing },
      width: { ideal: fine ? 3840 : 1920 },
      height: { ideal: fine ? 2160 : 1080 },
    },
  };
}

/** Continuous autofocus when the camera offers it (most Android phones in Chrome). */
export function focusAdvanced(caps: MediaTrackCapabilities): MediaTrackConstraintSet[] {
  const modes = (caps as { focusMode?: string[] }).focusMode;
  return Array.isArray(modes) && modes.includes('continuous')
    ? [{ focusMode: 'continuous' } as MediaTrackConstraintSet]
    : [];
}

export function torchSupported(caps: MediaTrackCapabilities): boolean {
  return (caps as { torch?: boolean }).torch === true;
}

export type ZoomRange = { min: number; max: number; step: number };

/** A zoom slider is only worth showing when the camera can really zoom. */
export function zoomRange(caps: MediaTrackCapabilities): ZoomRange | null {
  const z = (caps as { zoom?: { min?: number; max?: number; step?: number } }).zoom;
  if (!z || typeof z.min !== 'number' || typeof z.max !== 'number' || z.max <= z.min) return null;
  return { min: z.min, max: z.max, step: z.step ?? 0.1 };
}
