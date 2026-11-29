import PropTypes from 'prop-types'
import { useState } from 'react'
import './StaffAvatar.css'

function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  const first = parts[0][0]
  const last = parts.length > 1 ? parts[parts.length - 1][0] : ''
  return `${first}${last}`.toUpperCase()
}

// Staff profile photo with an initials fallback when there is no photo or it
// fails to load. Decorative by default because the name is always shown next to it.
export function StaffAvatar({ name, photoUrl, size = 'md', className = '', decorative = true }) {
  const [failedUrl, setFailedUrl] = useState(null)
  const showPhoto = Boolean(photoUrl) && failedUrl !== photoUrl
  const label = decorative ? undefined : `Photo of ${name || 'staff member'}`

  return (
    <span
      className={`staff-avatar staff-avatar--${size} ${className}`.trim()}
      aria-hidden={decorative ? 'true' : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={label}
    >
      {showPhoto ? (
        <img src={photoUrl} alt="" loading="lazy" decoding="async" onError={() => setFailedUrl(photoUrl)} />
      ) : (
        <span className="staff-avatar-initials">{initialsOf(name)}</span>
      )}
    </span>
  )
}

StaffAvatar.propTypes = {
  name: PropTypes.string,
  photoUrl: PropTypes.string,
  size: PropTypes.oneOf(['xs', 'sm', 'md', 'lg', 'xl']),
  className: PropTypes.string,
  decorative: PropTypes.bool,
}
