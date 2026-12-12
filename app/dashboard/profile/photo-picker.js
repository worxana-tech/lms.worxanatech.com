'use client'

import { useFormStatus } from 'react-dom'
import { Icon } from '../../icons'

function PickerButton() {
  const { pending } = useFormStatus()
  return <label className="avatar-edit" aria-busy={pending || undefined}>
    <span className="visually-hidden">{pending ? 'Uploading photo…' : 'Change profile photo'}</span>
    {pending ? <span className="avatar-spinner" aria-hidden="true" /> : <Icon name="camera" />}
    <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required disabled={pending}
      onChange={event => { if (event.target.files?.length) event.target.form.requestSubmit() }} />
  </label>
}

// Choosing a file uploads it straight away; the server checks type and size.
export function PhotoPicker({ action }) {
  return <form action={action} className="avatar-form"><PickerButton /></form>
}
