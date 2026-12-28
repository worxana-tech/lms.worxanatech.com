export function pageNumber(raw) {
  return typeof raw === 'string' && /^\d{1,5}$/.test(raw) ? Math.max(1, Number(raw)) : 1
}

export function paginationLink(path, filters, page, name = 'page') {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value))
  if (page > 1) query.set(name, page)
  return query.size ? `${path}?${query}` : path
}
