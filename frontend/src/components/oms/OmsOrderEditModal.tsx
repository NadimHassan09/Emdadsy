import { Link } from 'react-router-dom';

import { Button } from '../Button';
import { Modal } from '../Modal';
import { MSG_COD_LOCKED, MSG_COD_NO_RECORD, type AdminEditPlan } from '../../lib/oms-admin-edit';

/**
 * Owner request (2026-12-07): the "Edit" window for an order that can no longer get the full edit
 * (it left the warehouse, or picking started). It offers only the audited paths; see oms-admin-edit.ts.
 */
export function OmsOrderEditModal({
  open,
  onClose,
  plan,
  onEditShippingFee,
}: {
  open: boolean;
  onClose: () => void;
  plan: Extract<AdminEditPlan, { mode: 'limited' }>;
  onEditShippingFee: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Edit order">
      <div className="space-y-4" data-testid="order-edit-limited">
        <p className="text-sm text-text-muted">
          This order can no longer be edited in full. These changes are still possible, each with a reason in the
          order history:
        </p>
        <ul className="space-y-3">
          {plan.fee ? (
            <li className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle p-3">
              <div>
                <p className="text-sm font-medium text-text-strong">Shipping fee</p>
                <p className="text-xs text-text-muted">Audited fee adjustment.</p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                data-testid="order-edit-fee"
                onClick={() => {
                  onClose();
                  onEditShippingFee();
                }}
              >
                Edit shipping fee
              </Button>
            </li>
          ) : null}
          {plan.cod.state !== 'no_right' ? (
            <li className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle p-3">
              <div>
                <p className="text-sm font-medium text-text-strong">COD amount</p>
                <p className="text-xs text-text-muted">
                  {plan.cod.state === 'open'
                    ? 'Audited COD correction on the COD record.'
                    : plan.cod.state === 'locked'
                      ? MSG_COD_LOCKED
                      : MSG_COD_NO_RECORD}
                </p>
              </div>
              {plan.cod.state === 'open' ? (
                <Link
                  to={`/oms/cod/${plan.cod.codRecordId}`}
                  state={{ openCorrection: true }}
                  data-testid="order-edit-cod"
                  className="text-sm font-medium text-brand-700 hover:underline"
                  onClick={onClose}
                >
                  Correct COD
                </Link>
              ) : null}
            </li>
          ) : null}
        </ul>
        {plan.lockedReasons.length > 0 ? (
          <div className="rounded-lg bg-surface-sunken p-3">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">Locked</p>
            <ul className="list-disc space-y-1 ps-4 text-xs text-text-muted">
              {plan.lockedReasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}
