import type { ReactNode } from 'react';
import { Icon } from './Icon';

interface SelectProps {
  label: string;
  value: string;
  disabled?: boolean;
  title?: string;
  onChange: (value: string) => void;
  children: ReactNode;
}

export function Select({
  label,
  value,
  disabled,
  title,
  onChange,
  children,
}: SelectProps) {
  return (
    <label className="select" title={title}>
      <span>{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={event => onChange(event.target.value)}
      >
        {children}
      </select>
      <Icon name="chevron" />
    </label>
  );
}

interface UnavailableProps {
  label: string;
  reason: string;
}

/** An option that stays in its place, so it is clear why it cannot be used. */
export function Unavailable({ label, reason }: UnavailableProps) {
  return (
    <label className="select unavailable" title={reason}>
      <span>{label}</span>
      <select disabled>
        <option>{reason}</option>
      </select>
    </label>
  );
}
