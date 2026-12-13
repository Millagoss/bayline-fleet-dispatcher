import { useSyncExternalStore } from 'react'
import type { Ticket } from './shared/api'

export const tabs = ['report', 'requests', 'plan', 'history'] as const
export type Tab = typeof tabs[number]

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

export type Route = { page: string; id?: string; tab?: Tab; hash: string }

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  const [page, id, section] = hash.slice(1).split('/')
  const tab = tabs.find(value => value === section)
  return { page, id, tab, hash }
}

export function ticketLink(id: string, tab?: Tab) {
  return '#dispatch/' + encodeURIComponent(id) + (tab ? '/' + tab : '')
}

export function nextTab(t: Ticket): Tab {
  if (t.booking) return 'plan'
  if (t.shops.some(s => s.state === 'uncertain' || s.state === 'failed')) return 'requests'
  return t.plan.options.length ? 'plan' : 'requests'
}

export function actionFor(t: Ticket) {
  if (t.review) return 'Review assignment'
  if (t.booking) return t.booking.state === 'sent' ? null : 'Check booking'
  if (!t.shops.length) return 'Find repair shops'
  if (t.shops.some(s => s.state === 'uncertain')) return 'Verify delivery'
  if (t.shops.some(s => s.state === 'failed')) return 'Retry request'
  if (t.plan.options.length) return t.plan.best === null ? 'Review coverage' : 'Review booking'
  if (t.shops.some(s => s.state === 'draft')) return 'Review requests'
  return t.alerts.length ? 'Follow up' : null
}
