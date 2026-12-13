import { useEffect, useState } from 'react'
import { ArrowRight, ArrowUpRight, ClipboardList } from 'lucide-react'
import type { Ticket } from '../shared/api'
import { ticketLink } from '../navigation'

export function DriverLink({ url, onClick }: { url: string; onClick?: () => void }) {
  return (
    <a className="button driverLink" href={url} onClick={onClick}
      target="_blank" rel="noopener noreferrer" aria-label="Open driver form in a new tab">
      Driver form <ArrowUpRight />
    </a>
  )
}

// A new report must not replace the ticket the owner is editing.
export function IncomingReport({ tickets, selected }: { tickets: Ticket[]; selected?: string }) {
  const [seen, setSeen] = useState(() => new Set(tickets.map(t => t.id)))
  useEffect(() => {
    if (selected) setSeen(previous => previous.has(selected) ? previous : new Set(previous).add(selected))
  }, [selected])
  const incoming = tickets.find(t => t.id !== selected && !seen.has(t.id) &&
    !t.booking && t.shops.every(shop => shop.state === 'draft'))
  if (!incoming) return null
  return (
    <div className="incoming between" role="status">
      <span className="row"><ClipboardList />
        <strong>New driver report</strong> {incoming.vehicle} · {incoming.driver}
      </span>
      <a className="row" href={ticketLink(incoming.id, 'requests')}>Review requests <ArrowRight /></a>
    </div>
  )
}
