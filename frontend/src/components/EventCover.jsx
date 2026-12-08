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
    ? `aspect-video w-full overflow-hidden border-b border-outline-variant bg-surface-dark ${className}`
    : `aspect-video w-full overflow-hidden rounded-md border border-outline-variant bg-surface-dark ${className}`;

  if (src && !failed) {
    return (
      <div className={frameClass}>
        <img
          src={src}
          alt={alt}
          loading="lazy"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  return (
    <div
      role="img"
      aria-label={alt}
      className={`${frameClass} relative bg-gradient-to-br from-[#0B0D12] via-[#1C1F2A] to-[#2B3040] flex items-center justify-center`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-10 -right-10 w-36 h-36 rounded-full border border-highlighter/30 bg-highlighter/10"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-12 -left-8 w-32 h-32 rounded-full bg-highlighter/10"
      />
      <span
        className={`relative rounded-full border border-outline-dark bg-surface-dark/90 text-heading-dark font-semibold ${
          compact ? 'px-2 py-0.5 text-[11px]' : 'px-3.5 py-1 text-label-md'
        }`}
      >
        No cover image
      </span>
    </div>
  );
}
