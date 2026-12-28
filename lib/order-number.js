// The short number people read and quote: the first eight characters of the order's id, in capitals.
// Addresses and searches keep the full id, and the search box finds an order by either.
export function orderNumber(id) {
  return id.slice(0, 8).toUpperCase()
}
