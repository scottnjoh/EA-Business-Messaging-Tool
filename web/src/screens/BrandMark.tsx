/** The Elite Advisors mark: three bars (brand/README.md). Decorative: the name is always written next to it. */
export function BrandMark({ className = '' }: { className?: string }) {
  return (
    <svg className={`mark ${className}`.trim()} viewBox="0 0 40 32" aria-hidden="true" focusable="false">
      <rect width="40" height="7" rx="1" /><rect y="12.5" width="26" height="7" rx="1" /><rect y="25" width="40" height="7" rx="1" />
    </svg>
  );
}
