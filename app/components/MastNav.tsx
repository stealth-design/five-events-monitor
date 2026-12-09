/** "Events monitor · Events checklist" switch in the masthead. */
export default function MastNav({ active }: { active: 'monitor' | 'checklist' }) {
  return (
    <nav className="mast-title mast-nav" aria-label="Tools">
      <a href="/" className={active === 'monitor' ? 'active' : ''} aria-current={active === 'monitor' ? 'page' : undefined}>
        Events monitor
      </a>
      <a href="/checklist" className={active === 'checklist' ? 'active' : ''} aria-current={active === 'checklist' ? 'page' : undefined}>
        Events checklist
      </a>
    </nav>
  );
}
