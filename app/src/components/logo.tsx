/** The Airbag mark: a deployed airbag seen from the front, on the brand yellow. */
export function Mark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg className={className ? `logo-mark ${className}` : 'logo-mark'} width={size} height={size} viewBox="0 0 30 30" aria-hidden="true">
      <rect x="1" y="1" width="28" height="28" rx="7" fill="#FFD84A" stroke="#101418" strokeWidth="2" />
      <path d="M8 19a7 7 0 0 1 14 0" fill="none" stroke="#101418" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="15" cy="19" r="2.4" fill="#101418" />
    </svg>
  );
}
