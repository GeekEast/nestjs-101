import { useId, type ComponentProps, type ReactNode } from 'react';
import * as Radio from '@radix-ui/react-radio-group';
import { Check } from 'lucide-react';
import { cva, type VariantProps } from 'class-variance-authority';

// Adapted from shadcn/ui Button. See docs/third-party/shadcn-ui.LICENSE.txt.
const button = cva(
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-full text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:bg-border disabled:text-muted',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-on-primary hover:bg-primary-hover',
        secondary: 'border border-control bg-surface text-primary hover:bg-tint',
        ghost: 'text-primary hover:bg-tint',
        danger: 'bg-danger text-on-primary hover:bg-primary',
      },
      size: { default: 'px-5 py-2', icon: 'w-11 shrink-0' },
    },
    defaultVariants: { variant: 'primary', size: 'default' },
  },
);

export function Button({
  className,
  variant,
  size,
  type = 'button',
  ...props
}: ComponentProps<'button'> & VariantProps<typeof button>) {
  return (
    <button
      {...props}
      type={type}
      data-variant={variant ?? 'primary'}
      className={button({ variant, size, className })}
    />
  );
}

export function Toggle({
  pressed,
  children,
  ...props
}: Omit<ComponentProps<'button'>, 'aria-pressed' | 'className'> & { pressed: boolean }) {
  return (
    <button
      type="button"
      {...props}
      aria-pressed={pressed}
      className="cf-toggle min-h-11 rounded-compact border border-border bg-surface px-1 text-sm font-medium text-ink tabular-nums enabled:hover:border-selected enabled:hover:bg-tint aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary aria-pressed:enabled:hover:bg-primary-hover disabled:text-muted disabled:line-through"
    >
      {children}
    </button>
  );
}

type Field = { label: string; hint?: string; error?: string };
const fieldStyle =
  'min-h-11 w-full rounded-field border border-control bg-surface px-3 text-base font-normal text-ink placeholder:text-muted aria-invalid:border-danger';

function FieldFrame({
  label,
  hint,
  error,
  children,
}: Field & {
  children: (attrs: {
    id: string;
    'aria-invalid': boolean;
    'aria-describedby'?: string;
  }) => ReactNode;
}) {
  const id = useId();
  const message = error || hint;
  return (
    <div className="grid gap-1.5">
      <label className="text-sm font-semibold" htmlFor={id}>
        {label}
      </label>
      {children({
        id,
        'aria-invalid': Boolean(error),
        'aria-describedby': message ? id + '-message' : undefined,
      })}
      {message && (
        <span
          id={id + '-message'}
          className={error ? 'text-sm text-danger' : 'text-sm text-muted'}
          role={error ? 'alert' : undefined}
        >
          {message}
        </span>
      )}
    </div>
  );
}

export function TextField({
  label,
  hint,
  error,
  ...props
}: Field & Omit<ComponentProps<'input'>, 'id' | 'className'>) {
  return (
    <FieldFrame {...{ label, hint, error }}>
      {(attrs) => <input {...props} {...attrs} className={fieldStyle} />}
    </FieldFrame>
  );
}

export function SelectField({
  label,
  hint,
  error,
  ...props
}: Field & Omit<ComponentProps<'select'>, 'id' | 'className'>) {
  return (
    <FieldFrame {...{ label, hint, error }}>
      {(attrs) => <select {...props} {...attrs} className={fieldStyle} />}
    </FieldFrame>
  );
}

export const ChoiceGroup = Radio.Root;
export function Choice({ value, children }: { value: string; children: ReactNode }) {
  return (
    <Radio.Item className="cf-choice" value={value}>
      {children}
      <span className="ml-auto size-5 shrink-0 rounded-full border border-control">
        <Radio.Indicator className="flex size-full items-center justify-center rounded-full bg-primary text-on-primary">
          <Check size={16} aria-hidden />
        </Radio.Indicator>
      </span>
    </Radio.Item>
  );
}
