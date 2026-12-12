export function PageLoading({ label, shape = 'article', workspace = false }) {
  const grid = shape === 'catalogue'
  const dashboard = shape === 'dashboard'
  return <main id="main" className={workspace ? 'dashboard-overview route-loading' : 'shell route-loading'}
    data-route-loading>
    <p className="visually-hidden" role="status">{label}</p>
    <div aria-hidden="true" className="route-placeholder">
      {dashboard ? <>
        <div className="dash-hero">
          <div className="loading-line loading-kicker" />
          <div className="loading-line loading-title" />
          <div className="stat-tiles">{[0, 1, 2, 3].map(index => <div key={index} className="stat-tile loading-tile" />)}</div>
        </div>
        <div className="dash-grid dash-top">
          <div className="panel dash-card loading-card"><Lines /></div>
          <div className="panel dash-card loading-card"><Lines /></div>
        </div>
      </> : <>
        <div className="loading-line loading-title" />
        <div className={grid ? 'catalogue-grid' : undefined}>
          <div className="panel loading-card"><Lines /></div>
          {grid && <><div className="panel loading-card"><Lines /></div><div className="panel loading-card"><Lines /></div></>}
        </div>
      </>}
    </div>
  </main>
}

function Lines() {
  return <div className="loading-lines">
    <div className="loading-line" /><div className="loading-line" /><div className="loading-line" />
  </div>
}
