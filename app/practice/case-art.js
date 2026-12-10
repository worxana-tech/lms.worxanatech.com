// Small process diagrams double as the cover art for each practice case.
export function CaseArt({ slug }) {
  return <div className="case-art" data-case={slug} aria-hidden="true">
    <svg viewBox="0 0 320 112" fill="none" focusable="false">
      {slug === 'incident-triage' ? <g>
        <rect x="79" y="14" width="162" height="84" rx="13" fill="currentColor" opacity=".12" />
        <rect x="74" y="10" width="162" height="84" rx="13" stroke="currentColor" />
        <path d="M89 33h37m-37 7h19m-20 31h29l10-13 12 20 17-46 12 41 10-12h40" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="219" cy="61" r="4" fill="currentColor" />
      </g> : slug === 'laptop-request' ? <g stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round">
        <path d="M101 56h22q8 0 8-8v-9q0-8 8-8h29m-37 16v26q0 8 8 8h29m30-50h7q12 0 12 13v12h14" />
        <rect x="67" y="39" width="35" height="35" rx="9" fill="currentColor" fillOpacity=".16" />
        <rect x="168" y="16" width="31" height="31" rx="8" fill="currentColor" fillOpacity=".16" />
        <rect x="168" y="66" width="31" height="31" rx="8" />
        <circle cx="240" cy="56" r="11" fill="currentColor" />
        <path d="m176 31 5 5 9-10" strokeLinecap="round" />
      </g> : <g stroke="currentColor" strokeWidth="2">
        <rect x="85" y="18" width="149" height="77" rx="12" fill="currentColor" fillOpacity=".1" />
        <path d="M85 39h149m-119-25v11m69-11v11M100 53h32m-32 13h18m-18 13h28" strokeLinecap="round" />
        <rect x="145" y="49" width="43" height="9" rx="4.5" fill="currentColor" />
        <rect x="169" y="69" width="49" height="9" rx="4.5" />
      </g>}
    </svg>
  </div>
}
