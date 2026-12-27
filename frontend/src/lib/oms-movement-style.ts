import { movementStyle as stepStyle, type MovementStyle } from '../../../shared/design-system-next/lib/movement-style';

/**
 * The movement look is shared with the client portal (one source of colours and icons), so its keys name no
 * carrier. Only the admin gets the full label key (`babel_en_route`); its prefix is removed here.
 */
export { MOVEMENT_STYLES } from '../../../shared/design-system-next/lib/movement-style';

/** The step of a label key: `babel_en_route` -> `en_route`. */
export function movementStepKey(labelKey: string | null | undefined): string | null {
  return labelKey ? labelKey.replace(/^babel_/, '') : null;
}

/** The look of an admin label key. */
export function movementStyle(labelKey: string | null | undefined): MovementStyle {
  return stepStyle(movementStepKey(labelKey));
}
