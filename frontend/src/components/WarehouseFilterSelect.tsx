import { Select } from '@ds5';

/** The warehouse choice of a filter bar; `options` come from `useWarehouseFilter`, "all" first. */
export function WarehouseFilterSelect({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (warehouseId: string) => void;
}) {
  return (
    <Select aria-label={label} name="warehouseId" value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value || 'all'} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}
