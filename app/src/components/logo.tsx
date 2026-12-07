/**
 * The Airbag mark: SOL's price drops, touches the airbag and bounces back up. The low point
 * resting on the cushion is the touch a market settles on; the rise after it is the cover
 * paying out. On the brand yellow, drawn to read at favicon size.
 */
export function Mark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg className={className ? `logo-mark ${className}` : 'logo-mark'} width={size} height={size} viewBox="0 0 30 30" aria-hidden="true">
      <rect x="1" y="1" width="28" height="28" rx="7" fill="#FFD84A" stroke="#101418" strokeWidth="2" />
      <path
        d="M6.5 7.5 L10.5 12 L13 10 L15.5 18.6 L18.6 13.6 L23.5 8.6"
        fill="none"
        stroke="#101418"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="6" y="20.2" width="18" height="4.8" rx="2.4" fill="#101418" />
    </svg>
  );
}
