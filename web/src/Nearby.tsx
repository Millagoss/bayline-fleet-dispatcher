import { useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, LocateFixed, MapPin, Plus, Search, Truck, X } from 'lucide-react'
import { api, cents, money, type Place, type Shop } from './api'
import type { Panel } from './Requests'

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

type Results = { origin: string; places: Place[]; searchId: string }

export function RemoveShop({ t, shop, busy, mutate, compact }: Pick<Panel, 't' | 'busy' | 'mutate'> & { shop: Shop; compact?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  if (t.booking || shop.state !== 'draft') return null
  const label = 'Remove ' + shop.name
  return <>
    <button type="button" className="removeShop" disabled={busy} title={label} aria-label={label}
      onClick={() => dialog.current?.showModal()}><X />{!compact && 'Remove'}</button>
    <dialog ref={dialog} className="removeDialog" aria-label={label}>
      <h3>Remove {shop.name}?</h3>
      <p>This discards the unsent draft and its transport estimate for this ticket. You can add the shop again.</p>
      <div className="row">
        <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className="confirmRemove" disabled={busy} onClick={() => {
          dialog.current?.close()
          void mutate(t.id + '/shop/' + shop.requestId + '/remove', { version: t.version }, shop.name + ' removed.')
        }}>Remove shop</button>
      </div>
    </dialog>
  </>
}

export function Discovery({ t, mode, mutate, busy, editing }: Panel & { editing: boolean }) {
  const demo = mode === 'demo'
  const [area, setArea] = useState(demo ? 'Riverside depot' : t.area ?? '')
  const [result, setResult] = useState<Results>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [manual, setManual] = useState(false)
  const [name, setName] = useState('')
  const [open, setOpen] = useState(true)
  const [working, setWorking] = useState('')
  if (t.booking) return null
  function viewRequest(i: number) {
    const card = document.getElementById('shop-' + i)
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'center' })
  }
  async function add(values: { name: string } | { searchId: string; id: string }, index?: number) {
    setWorking('name' in values ? 'manual' : values.id)
    try {
      const path = index === undefined ? '/shops' : '/shop/' + index
      if (await mutate(t.id + path, { version: t.version, ...values }, 'Request ready to review. No email sent.')) {
        if ('name' in values) {
          setManual(false)
          setName('')
          requestAnimationFrame(() => viewRequest(t.nextRequestId))
        }
      }
    } finally { setWorking('') }
  }
  async function search() {
    setOpen(true)
    setPending(true)
    setResult(undefined)
    setError('')
    try {
      const found = await api<Results>('owner/nearby', { area: area.trim() })
      if (!t.nextRequestId && found.places.length) {
        await mutate(t.id + '/nearest', { version: t.version, searchId: found.searchId },
          found.places.length === 1 ? 'One nearby draft ready. No email sent.' : 'Two nearest drafts ready. No email sent.')
      }
      setResult(found)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Search unavailable.')
    } finally { setPending(false) }
  }
  return <section className="inset discovery">
    <div className="between"><h3><MapPin />Nearby repair shops</h3><small>{demo ? 'Fictional shops' : 'Within 16 km'}</small></div>
    <form className="row" onSubmit={e => { e.preventDefault(); void search() }}>
      <input required minLength={2} maxLength={140} placeholder="Landmark and city, or latitude, longitude"
        aria-label="Search near" value={area} readOnly={demo || pending}
        onChange={e => { setArea(e.target.value); setResult(undefined) }} />
      <button className="primary" disabled={busy || pending || area.trim().length < 2}><Search />{pending ? 'Searching…' : 'Find nearby shops'}</button>
    </form>
    <small>{demo ? 'Demo mode uses the sample depot.' : <>Search sends only the location to Photon. © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>.</>} One-way estimate at $5/km straight-line. Replace with a transport quote below.</small>
    {!t.nextRequestId && <strong>The first search prepares drafts for the two closest results. Review each email before sending.</strong>}
    {t.shops.length === 2 && t.nextRequestId === 2 && t.shops.every(s => s.place && s.state === 'draft') &&
      <strong>Two shops selected near {t.shops[0].place?.origin}. Review, remove or add shops before sending.</strong>}
    {error && <p role="alert" className="warning">{error}</p>}
    {result && <>
      <div className="between">
        <strong role="status">{result.places.length} near {result.origin}</strong>
        {!!result.places.length && <button className="link" type="button" onClick={() => setOpen(!open)}>
          {open ? <>Hide results <ChevronUp /></> : <>Show results <ChevronDown /></>}</button>}
      </div>
      {!result.places.length && <p>Try another location or add a shop manually below.</p>}
      {open && !!result.places.length && <>
        <small>Nearest first. Add shops to prepare drafts. Each email needs separate approval.</small>
        <div className="nearbyList">{result.places.map(p => {
          const existing = t.shops.find(s => s.place ? s.place.id === p.id : s.name.toLowerCase() === p.name.toLowerCase())
          const selected = existing && (existing.place || existing.state !== 'draft')
          return <article key={p.id} className={selected ? 'chosen' : undefined}>
            <div className="placeIdentity">
              <strong>{p.name}</strong>
              <small>{p.address || 'Address unavailable'} {!demo && <a href={'https://www.openstreetmap.org/' + p.id}
                target="_blank" rel="noreferrer">Map ↗</a>}</small>
            </div>
            <div className="placeCost"><b>{p.distance.toFixed(1)} km</b><small>{money(p.estimate)} est. transport</small></div>
            {selected ? <button type="button" className="link" onClick={() => viewRequest(existing.requestId)}><Check /> View request</button> :
              <button type="button" disabled={busy || !!working || (!!existing && editing)}
                onClick={() => void add({ searchId: result.searchId, id: p.id }, existing?.requestId)}>
                {working === p.id ? 'Saving…' : existing ? 'Apply estimate' : <><Plus /> Add shop</>}</button>}
          </article>
        })}</div>
        {editing && <small>Close the email editor before applying an estimate to an existing draft.</small>}
      </>}
    </>}
    <button type="button" className="link manualShop" aria-expanded={manual} onClick={() => setManual(!manual)}>
      <Plus />{manual ? 'Cancel manual entry' : 'Add a shop manually'}</button>
    {manual && <form className="row" onSubmit={e => { e.preventDefault(); void add({ name: name.trim() }) }}>
      <input aria-label="New shop name" value={name} onChange={e => setName(e.target.value)} placeholder="Shop name" required minLength={2} maxLength={80} />
      <button type="submit" disabled={busy || !!working || name.trim().length < 2}>Create draft</button>
    </form>}
    <div className="requestShelf">
      <b>Shop requests ({t.shops.length})</b>
      <div className="row">{t.shops.map(s => <div key={s.requestId} className="requestChip">
        <button type="button" onClick={() => viewRequest(s.requestId)}>
          {s.name} <span>{s.quote ? 'Quoted' : s.sent ? 'Sent' : s.state === 'draft' ? 'Draft' : 'Check'}</span>
        </button>
        <RemoveShop t={t} shop={s} busy={busy} mutate={mutate} compact />
      </div>)}</div>
      {!demo && <small>All deliveries go to approved test inboxes. Different shops can share a test inbox.</small>}
    </div>
  </section>
}

export function ShopDistance({ shop }: { shop: Shop }) {
  const p = shop.place
  return p && <small>{p.address} · {p.distance.toFixed(1)} km from {p.origin} · {shop.transport === undefined ? 'Transport unset' : money(shop.transport) + ' transport'}</small>
}

export function Transport({ t, mutate, busy }: Panel) {
  if (t.booking || !t.shops.length) return null
  return <details className="transport inset">
    <summary><Truck /> Transport costs · {t.shops.length > 2 ? t.shops.length + ' shops' : t.shops.map(s => s.transport === undefined ? 'Unset' : money(s.transport)).join(' / ')}</summary>
    <form className="stack" onSubmit={e => {
      e.preventDefault()
      const form = new FormData(e.currentTarget)
      void mutate(t.id + '/transport', { version: t.version, costs: t.shops.map((_, i) => form.get('cost' + i) === '' ? null : cents(form.get('cost' + i))) }, 'Transport costs saved. Recommendation updated.')
    }}>
      <small>Enter the full cost of getting the van to each shop in USD. Unset costs are excluded. Use zero if included in the repair.</small>
      <div className="pair">{t.shops.map((s, i) => <label key={i}>{s.name} ($)
        <input type="number" min="0" max="1000000" step="0.01" placeholder="Unset" name={'cost' + i}
          defaultValue={s.transport === undefined ? '' : s.transport / 100} />
        {s.place && <small>{s.place.distance.toFixed(1)} km · {money(s.place.estimate)} estimated</small>}
      </label>)}</div>
      <button className="primary alignEnd" disabled={busy}>Save transport costs</button>
    </form>
  </details>
}
