// Re-mounts on every navigation, so each page eases in. Pure CSS: content is visible even before scripts load.
export default function Template({ children }) {
  return <div className="page-enter">{children}</div>
}
