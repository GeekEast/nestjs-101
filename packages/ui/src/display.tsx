import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { CircleCheck, CircleAlert, Info, TriangleAlert } from 'lucide-react';

export function Brand() {
  return (
    <span className="inline-flex items-center gap-2 text-2xl font-bold tracking-tight text-ink">
      <svg
        className="text-accent"
        aria-hidden="true"
        viewBox="0 0 40 40"
        width="35"
        height="35"
        fill="currentColor"
      >
        {[0, 90, 180, 270].map((turn) => (
          <path
            key={turn}
            transform={`rotate(${turn} 20 20)`}
            d="M19 19C11 18 7 14 7 8a6 6 0 0 1 12 0Z"
          />
        ))}
      </svg>
      CareFlow
    </span>
  );
}

const tones = {
  neutral: 'bg-tint text-primary',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-error-soft text-danger',
};
type Message = { tone?: keyof typeof tones; children: ReactNode };

export function Badge({ tone = 'neutral', children }: Message) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function Alert({ tone = 'neutral', children }: Message) {
  const Icon = {
    neutral: Info,
    success: CircleCheck,
    warning: TriangleAlert,
    danger: CircleAlert,
  }[tone];
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={`flex items-center gap-3 rounded-field p-4 text-sm ${tones[tone]}`}
    >
      <Icon aria-hidden size={20} className="shrink-0" />
      {children}
    </div>
  );
}

export function Card({ className = '', ...props }: ComponentProps<'section'>) {
  return (
    <section
      {...props}
      className={`rounded-panel border border-border bg-surface shadow-panel ${className}`}
    />
  );
}

// Reserve space and announce the read immediately. Fast reads never paint the bars.
function SectionSkeleton({ label, rows }: { label: string; rows: boolean }) {
  const [visible, reveal] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => reveal(true), 150);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" className="grid gap-4 py-5">
      <span className="sr-only">{label}</span>
      <div
        aria-hidden="true"
        className={`grid gap-4 ${visible ? 'animate-pulse' : 'invisible'}`}
      >
        {rows ? (
          [1, 2, 3].map((row) => (
            <div
              key={row}
              className="flex items-center justify-between gap-4 rounded-field border border-border p-4"
            >
              <div className="grid w-2/3 gap-2">
                <div className="h-4 w-2/3 rounded-field bg-border" />
                <div className="h-3 w-full rounded-field bg-border" />
              </div>
              <div className="h-7 w-1/5 rounded-field bg-border" />
            </div>
          ))
        ) : (
          <>
            <div className="h-4 w-1/3 rounded-field bg-border" />
            <div className="h-3 w-11/12 rounded-field bg-border" />
            <div className="h-3 w-2/3 rounded-field bg-border" />
          </>
        )}
      </div>
    </div>
  );
}

export function Skeleton({
  label,
  variant = 'line',
}: {
  label: string;
  variant?: 'line' | 'section' | 'rows';
}) {
  if (variant !== 'line') return <SectionSkeleton label={label} rows={variant === 'rows'} />;
  return (
    <div role="status" className="animate-pulse rounded-field bg-border h-11">
      <span className="sr-only">{label}</span>
    </div>
  );
}
