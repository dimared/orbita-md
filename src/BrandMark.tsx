export function BrandMark({small = false}: {small?: boolean}) {
  return <span className={`brand-mark${small ? ' small' : ''}`} aria-hidden="true"><svg viewBox="0 0 32 32" fill="none">{[0, -60, 60].map((angle) => <ellipse key={angle} cx="16" cy="16" rx="11.5" ry="4.8" transform={`rotate(${angle} 16 16)`} stroke="currentColor" strokeWidth="1.5" />)}<circle cx="16" cy="16" r="2.7" fill="currentColor" /><circle cx="21.75" cy="6.04" r="1.65" fill="currentColor" /></svg></span>;
}
