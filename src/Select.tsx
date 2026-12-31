import type { ReactNode } from 'react';
import { Icon } from './Icon';

interface SelectProps {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
}

export function Select({
  label,
  value,
  disabled,
  onChange,
  children,
}: SelectProps) {
  return (
    <label className="select">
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
