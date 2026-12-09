import Link from 'next/link'
import { paginationLink } from '../../lib/paging'

export function Paging({ path, filters = {}, page, hasMore }) {
  if (page === 1 && !hasMore) return null
  return <nav aria-label="Results pages" className="account-links">
    {page > 1 && <Link href={paginationLink(path, filters, page - 1)}>Previous page</Link>}
    <span>Page {page}</span>
    {hasMore && <Link href={paginationLink(path, filters, page + 1)}>Next page</Link>}
  </nav>
}
