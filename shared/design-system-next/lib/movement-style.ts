/**
 * Shared by both portals (moved from the admin, 2026-12-16: the client cards use the same icons).
 * Owner 2026-12-12: every built-in shipment-movement status has its own colour and icon, so staff can
 * read the movement log at a glance. Keyed by the EMDAD label key the API sends (`labelKey`): the staff
 * built-in labels, the Babel approved labels and the generic label of each normalized status. A custom
 * movement and an unknown key use the neutral style.
 */
export type MovementTone =
  | 'indigo'
  | 'sky'
  | 'blue'
  | 'violet'
  | 'teal'
  | 'amber'
  | 'orange'
  | 'yellow'
  | 'rose'
  | 'red'
  | 'emerald'
  | 'slate';

export type MovementStyle = { tone: MovementTone; icon: string };

const NEUTRAL: MovementStyle = { tone: 'slate', icon: 'fa-circle-info' };

export const MOVEMENT_STYLES: Record<string, MovementStyle> = {
  // Staff built-in labels (in journey order).
  left_main_warehouse: { tone: 'indigo', icon: 'fa-warehouse' },
  arrived_departure_centre: { tone: 'teal', icon: 'fa-building-flag' },
  in_transit_between_governorates: { tone: 'blue', icon: 'fa-route' },
  arrived_delivery_city: { tone: 'sky', icon: 'fa-city' },
  contacted_delivery_agreed: { tone: 'emerald', icon: 'fa-handshake' },
  contacted_no_answer: { tone: 'amber', icon: 'fa-phone-slash' },
  phone_off_message_sent: { tone: 'orange', icon: 'fa-comment-sms' },
  delivery_postponed: { tone: 'yellow', icon: 'fa-calendar-days' },
  undeliverable_phone_closed: { tone: 'rose', icon: 'fa-ban' },
  returned_customer_refused: { tone: 'red', icon: 'fa-hand' },
  failed_attempt: { tone: 'red', icon: 'fa-circle-xmark' },
  // D-141: the built-in closing step.
  delivered_successfully: { tone: 'emerald', icon: 'fa-circle-check' },
  custom_movement: { tone: 'slate', icon: 'fa-pen' },
  // Carrier labels.
  generic_transfer_point: { tone: 'sky', icon: 'fa-building' },
  // D-141: Babel's arrival named by its stage (same look as the staff steps of the same name).
  babel_arrived_departure_centre: { tone: 'teal', icon: 'fa-building-flag' },
  babel_arrived_delivery_city: { tone: 'sky', icon: 'fa-city' },
  babel_en_route: { tone: 'blue', icon: 'fa-truck-fast' },
  generic_in_transit: { tone: 'blue', icon: 'fa-truck-fast' },
  babel_out_for_delivery: { tone: 'violet', icon: 'fa-truck' },
  generic_out_for_delivery: { tone: 'violet', icon: 'fa-truck' },
  babel_delivery_contact: { tone: 'teal', icon: 'fa-phone' },
  babel_delivered: { tone: 'emerald', icon: 'fa-circle-check' },
  generic_delivered: { tone: 'emerald', icon: 'fa-circle-check' },
  generic_delivery_failed: { tone: 'red', icon: 'fa-circle-xmark' },
  generic_return_created: { tone: 'orange', icon: 'fa-rotate-left' },
  generic_returning_to_sender: { tone: 'orange', icon: 'fa-rotate-left' },
  generic_returned_to_sender: { tone: 'orange', icon: 'fa-box' },
  generic_returned: { tone: 'orange', icon: 'fa-box' },
  generic_cancelled: { tone: 'rose', icon: 'fa-ban' },
  // P-010: the return path in the return colour (never the delivered green, never the cancel rose);
  // the delivery point is a place, like the delivery city.
  shipment_stopped_return: { tone: 'orange', icon: 'fa-hand' },
  babel_returned_to_warehouse: { tone: 'orange', icon: 'fa-warehouse' },
  babel_arrived_delivery_point: { tone: 'sky', icon: 'fa-location-dot' },
  shipment_update: NEUTRAL,
};

/**
 * The look of one step. The admin passes the full label key; the client portal gets a key without the
 * carrier prefix (`en_route`, never `babel_en_route`, D-141), so both forms are looked up.
 */
export function movementStyle(labelKey: string | null | undefined): MovementStyle {
  if (!labelKey) return NEUTRAL;
  return MOVEMENT_STYLES[labelKey] || MOVEMENT_STYLES[`babel_${labelKey}`] || MOVEMENT_STYLES[`generic_${labelKey}`] || NEUTRAL;
}

/** Tailwind classes of a tone: the card, the round icon badge and the "Latest" dot. */
export const MOVEMENT_TONE_CLASSES: Record<MovementTone, { card: string; icon: string; dot: string }> = {
  indigo: {
    card: 'bg-indigo-50/90 border-indigo-200 text-indigo-950 dark:bg-indigo-950/30 dark:border-indigo-800 dark:text-indigo-100',
    icon: 'bg-indigo-600 text-white',
    dot: 'bg-indigo-500',
  },
  sky: {
    card: 'bg-sky-50/90 border-sky-200 text-sky-950 dark:bg-sky-950/30 dark:border-sky-800 dark:text-sky-100',
    icon: 'bg-sky-600 text-white',
    dot: 'bg-sky-500',
  },
  blue: {
    card: 'bg-blue-50/90 border-blue-200 text-blue-950 dark:bg-blue-950/30 dark:border-blue-800 dark:text-blue-100',
    icon: 'bg-blue-600 text-white',
    dot: 'bg-blue-500',
  },
  violet: {
    card: 'bg-violet-50/90 border-violet-200 text-violet-950 dark:bg-violet-950/30 dark:border-violet-800 dark:text-violet-100',
    icon: 'bg-violet-600 text-white',
    dot: 'bg-violet-500',
  },
  teal: {
    card: 'bg-teal-50/90 border-teal-200 text-teal-950 dark:bg-teal-950/30 dark:border-teal-800 dark:text-teal-100',
    icon: 'bg-teal-600 text-white',
    dot: 'bg-teal-500',
  },
  amber: {
    card: 'bg-amber-50/90 border-amber-200 text-amber-950 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-100',
    icon: 'bg-amber-500 text-white',
    dot: 'bg-amber-500',
  },
  orange: {
    card: 'bg-orange-50/90 border-orange-200 text-orange-950 dark:bg-orange-950/30 dark:border-orange-800 dark:text-orange-100',
    icon: 'bg-orange-500 text-white',
    dot: 'bg-orange-500',
  },
  yellow: {
    card: 'bg-yellow-50/90 border-yellow-200 text-yellow-950 dark:bg-yellow-950/30 dark:border-yellow-800 dark:text-yellow-100',
    icon: 'bg-yellow-500 text-white',
    dot: 'bg-yellow-500',
  },
  rose: {
    card: 'bg-rose-50/90 border-rose-200 text-rose-950 dark:bg-rose-950/30 dark:border-rose-800 dark:text-rose-100',
    icon: 'bg-rose-600 text-white',
    dot: 'bg-rose-500',
  },
  red: {
    card: 'bg-red-50/90 border-red-200 text-red-950 dark:bg-red-950/30 dark:border-red-800 dark:text-red-100',
    icon: 'bg-red-600 text-white',
    dot: 'bg-red-500',
  },
  emerald: {
    card: 'bg-emerald-50/90 border-emerald-200 text-emerald-950 dark:bg-emerald-950/30 dark:border-emerald-800 dark:text-emerald-100',
    icon: 'bg-emerald-600 text-white',
    dot: 'bg-emerald-500',
  },
  slate: {
    card: 'bg-slate-50/90 border-slate-200 text-slate-900 dark:bg-slate-800/40 dark:border-slate-700 dark:text-slate-100',
    icon: 'bg-slate-500 text-white',
    dot: 'bg-slate-400',
  },
};
