/** The crash-test marker: the site's sign for "this is only a test". */
export function Target({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="15" fill="var(--signal)" />
      <path d="M16 16V3a13 13 0 0 1 13 13zM16 16v13A13 13 0 0 1 3 16z" fill="var(--on-signal)" />
      <circle cx="16" cy="16" r="13.5" fill="none" stroke="var(--on-signal)" strokeWidth="3" />
    </svg>
  )
}
