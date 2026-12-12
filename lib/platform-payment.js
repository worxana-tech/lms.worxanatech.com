import { createHash } from 'node:crypto'

export function paymentDetails(row, env = process.env) {
  const vpa = row.upi_vpa || env.UPI_PAYEE_VPA?.trim()
  if (!vpa || !/^[A-Za-z0-9._-]+@[A-Za-z0-9_-]+$/.test(vpa)) return {}
  // Never display the bundled bank QR next to a different payment destination.
  const original = !row.qr_path && createHash('sha256').update(vpa.toLowerCase()).digest('hex') ===
    '3684896daa3203d469e9f20c4f76d9e179917fe96707872427d2bf873d668f8b'
  const payee = row.upi_name || env.UPI_PAYEE_NAME?.trim() || (original ? row.legal_name : null)
  return { vpa, payee, original, image: row.qrUrl || (original ? '/payments/worxana-hdfc-qr.jpg' : null) }
}
