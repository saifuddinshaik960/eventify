export function LoadingState({ label = 'Loading…', variant = 'cards' }) {
  if (variant === 'compact') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="card-surface p-5 flex items-center gap-3 text-body-lg text-body-light"
      >
        <span
          aria-hidden="true"
          className="skeleton-block h-4 w-4 rounded-full shrink-0"
        />
        <span>{label}</span>
      </div>
    );
  }

  if (variant === 'list') {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-4">
        <span className="sr-only">{label}</span>
        {[0, 1, 2].map((idx) => (
          <div
            key={idx}
            aria-hidden="true"
            className="card-surface p-5 flex flex-col md:flex-row gap-4 items-stretch md:items-center"
          >
            <div className="skeleton-block aspect-video w-full md:w-52 shrink-0" />
            <div className="flex-1 flex flex-col gap-3">
              <div className="flex gap-2">
                <div className="skeleton-block h-6 w-20 rounded-full" />
                <div className="skeleton-block h-6 w-16 rounded-full" />
              </div>
              <div className="skeleton-block h-6 w-2/3" />
              <div className="skeleton-block h-4 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      <div
        aria-hidden="true"
        className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
      >
        {[0, 1, 2].map((idx) => (
          <div key={idx} className="card-surface overflow-hidden flex flex-col">
            <div className="skeleton-block aspect-video w-full rounded-none" />
            <div className="p-5 flex flex-col gap-3">
              <div className="flex justify-between gap-2">
                <div className="skeleton-block h-6 w-24 rounded-full" />
                <div className="skeleton-block h-6 w-14 rounded-full" />
              </div>
              <div className="skeleton-block h-6 w-3/4" />
              <div className="skeleton-block h-4 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function EmptyState({ title, description, action = null }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="card-surface border-dashed p-6 sm:p-8 flex flex-col gap-3 items-start"
    >
      <div
        aria-hidden="true"
        className="h-9 w-9 rounded-full bg-surface-container border border-outline-variant flex items-center justify-center text-label-md text-ink"
      >
        —
      </div>
      <h2 className="text-card-title text-ink m-0">{title}</h2>
      {description && <p className="text-body-lg text-body-light m-0 max-w-xl">{description}</p>}
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-error bg-error-tint p-5 text-error flex flex-col gap-3 items-start"
    >
      <p className="text-body-lg font-semibold m-0">{message || 'Something went wrong.'}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-outline">
          Try again
        </button>
      )}
    </div>
  );
}

export function StatusBadge({ label, tone = 'neutral' }) {
  const tones = {
    ok: 'bg-success-tint text-on-success-tint border-success/20',
    error: 'bg-error-tint text-error border-error/20',
    dark: 'bg-primary-deep text-on-primary-deep border-transparent',
    neutral: 'bg-paper-end text-ink border-outline-variant',
  };

  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-label-md whitespace-nowrap ${
        tones[tone] || tones.neutral
      }`}
    >
      {label}
    </span>
  );
}
