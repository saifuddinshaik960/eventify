import { useEffect, useState } from 'react';

export function EventCover({
  src,
  alt = 'Event cover image',
  className = '',
  compact = false,
  flush = false,
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const frameClass = flush
    ? `aspect-video w-full overflow-hidden border-b-2 border-ink bg-surface-dark ${className}`
    : `aspect-video w-full overflow-hidden rounded-md border-2 border-ink bg-surface-dark ${className}`;

  if (src && !failed) {
    return (
      <div className={frameClass}>
        <img
          src={src}
          alt={alt}
          loading="lazy"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  return (
    <div
      role="img"
      aria-label={alt}
      className={`${frameClass} relative bg-surface-dark flex items-center justify-center`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 640 360"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 w-full h-full"
      >
        <defs>
          <pattern id="zine-grid" width="32" height="32" patternUnits="userSpaceOnUse">
            <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#27272A" strokeWidth="1.5" />
          </pattern>
        </defs>
        <rect width="640" height="360" fill="#111111" />
        <rect width="640" height="360" fill="url(#zine-grid)" />
        <circle cx="540" cy="68" r="78" fill="#84CC16" fillOpacity="0.22" stroke="#84CC16" strokeWidth="2" />
        <rect x="34" y="254" width="116" height="68" rx="8" fill="#16A34A" fillOpacity="0.22" stroke="#16A34A" strokeWidth="2" />
      </svg>
      <span
        className={`relative rounded-md border-2 border-ink bg-paper text-ink font-bold shadow-zine-sm ${
          compact ? 'px-2 py-0.5 text-[11px]' : 'px-3.5 py-1 text-label-md'
        }`}
      >
        No cover image
      </span>
    </div>
  );
}
