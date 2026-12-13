import { useState } from 'react'
import { LocateFixed } from 'lucide-react'

export function DriverArea() {
  const [area, setArea] = useState('')
  const [locating, setLocating] = useState(false)
  const [error, setError] = useState(false)
  function locate() {
    setLocating(true)
    setError(false)
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setArea(coords.latitude.toFixed(3) + ', ' + coords.longitude.toFixed(3))
      setLocating(false)
    }, () => { setLocating(false); setError(true) }, { timeout: 8000 })
  }
  return <div className="areaField">
    <label>Van location · Optional
      <input name="area" maxLength={140} value={area} readOnly={locating} onChange={e => setArea(e.target.value)}
        placeholder="Landmark and city, or latitude, longitude" />
    </label>
    {navigator.geolocation && <button type="button" className="link" disabled={locating} onClick={locate}>
      <LocateFixed />{locating ? 'Locating…' : 'Use device location'}</button>}
    {error && <small role="alert">Location unavailable. Type a nearby landmark or skip.</small>}
    <small>Shared with the owner for finding shops. Use a public landmark for privacy.</small>
  </div>
}
