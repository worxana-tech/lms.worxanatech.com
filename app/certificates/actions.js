'use server'

import { certificateId } from '../../lib/certificate-id'
import { verifyHolder } from './[certificate]/actions'

// The same answer whether the number is unknown, the name is wrong or the certificate was cancelled.
export async function checkCertificate(previous, form) {
  return verifyHolder(certificateId(form.get('certificate')), previous, form)
}
