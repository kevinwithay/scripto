interface BrandProps {
  size?: number;
  wordmark?: boolean;
  className?: string;
}

/** The Scripto mark: a cream page with a coral folded corner. */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="11" fill="#E95932" />
      <path
        d="M12.5 8.5h10.2L29 14.7V30a2.2 2.2 0 0 1-2.2 2.2H12.5A2.2 2.2 0 0 1 10.3 30V10.7a2.2 2.2 0 0 1 2.2-2.2Z"
        fill="#FFF8EC"
      />
      <path d="M22.7 8.5 29 14.7h-4.6a1.7 1.7 0 0 1-1.7-1.7V8.5Z" fill="#F6B69F" />
      <path
        d="M15.6 20.2h9.2M15.6 24.4h6.4"
        stroke="#231D18"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Brand({ size = 34, wordmark = true, className = '' }: BrandProps) {
  return (
    <span className={`brand ${className}`}>
      <LogoMark size={size} />
      {wordmark && (
        <span className="brand-word" aria-label="Scripto">
          Scripto<span className="brand-dot">.</span>
        </span>
      )}
    </span>
  );
}
