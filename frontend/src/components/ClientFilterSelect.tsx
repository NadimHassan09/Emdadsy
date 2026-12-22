import { companyFilterComboboxOptions } from '../lib/company-filter-options';
import { Combobox } from './Combobox';

/**
 * P-005 (D-157): the one client list of the admin app, searched by name. Use it wherever a page asks for a client;
 * a plain drop-down of 33 clients cannot be searched.
 */
export function ClientFilterSelect({
  label,
  allLabel,
  clients,
  value,
  onChange,
  inTag = false,
  extraOptions = [],
  className = '',
  id,
  'data-testid': testId,
}: {
  /** Read by screen readers; the field itself shows the client or `allLabel`. */
  label: string;
  /** The first choice (no client), also shown while nothing is chosen. */
  allLabel: string;
  clients: { id: string; name: string }[] | undefined;
  value: string;
  onChange: (companyId: string) => void;
  /** Inside a filter tag: the list opens at once, in place. */
  inTag?: boolean;
  /** Choices that are not a client, after the first one (a shared rate card). */
  extraOptions?: { value: string; label: string }[];
  className?: string;
  id?: string;
  'data-testid'?: string;
}) {
  const [all, ...rest] = companyFilterComboboxOptions(clients, allLabel);
  return (
    <Combobox
      ariaLabel={label}
      value={value}
      onChange={onChange}
      options={[all!, ...extraOptions, ...rest]}
      placeholder={allLabel}
      clearable={false}
      dropdownInFlow={inTag}
      autoFocus={inTag}
      className={`ed-client-field ${inTag ? '' : className || 'ed-client-filter'}`}
      listClassName="ed-client-list"
      id={id}
      data-testid={testId}
    />
  );
}
