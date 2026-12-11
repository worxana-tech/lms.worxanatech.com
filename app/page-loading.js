export function PageLoading({ label, shape = 'article', workspace = false }) {
  const grid = shape === 'catalogue'
  const dashboard = shape === 'dashboard'
  return <main id="main" className={workspace ? 'dashboard-overview route-loading' : 'shell route-loading'}
    data-route-loading>
    <p className="route-loading-label" role="status">{label}</p>
    <div aria-hidden="true" className="route-placeholder">
      {dashboard ? <>
        <div className="workspace-banner dashboard-heading"><div className="loading-line loading-title" /></div>
        <div className="panel dashboard-card next-learning"><Lines /></div>
        <div className="dashboard-columns">
          <div className="panel dashboard-card"><Lines /></div>
          <div className="panel dashboard-card"><Lines /></div>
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
