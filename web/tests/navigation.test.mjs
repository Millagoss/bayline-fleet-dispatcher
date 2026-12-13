import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actionFor, nextTab, ticketLink } from '../src/navigation.ts'

function ticket(states, extras = {}) {
  return {
    id: 'FD-107', alerts: [], shops: states.map(state => ({ state })),
    plan: { options: [], best: null }, ...extras,
  }
}

test('new reports and unsent drafts lead to shop review', () => {
  const t = ticket(['sent', 'draft'])
  assert.equal(ticketLink(t.id, nextTab(t)), '#dispatch/FD-107/requests')
  assert.equal(actionFor(t), 'Review requests')
})

test('waiting for replies only requires action after a reminder', () => {
  const t = ticket(['sent', 'sent'])
  assert.equal(actionFor(t), null)
  assert.equal(nextTab(t), 'requests')
  assert.equal(actionFor({ ...t, alerts: ['Overdue'] }), 'Follow up')
})

test('a feasible quote leads to booking, an uncovered plan leads to coverage review', () => {
  const t = ticket(['sent', 'sent'], { plan: { options: [{}], best: 0 } })
  assert.equal(nextTab(t), 'plan')
  assert.equal(actionFor(t), 'Review booking')
  assert.equal(actionFor({ ...t, plan: { ...t.plan, best: null } }), 'Review coverage')
})

test('unresolved sends and changed assignments remain actionable', () => {
  const t = ticket(['sent', 'uncertain'], { plan: { options: [{}], best: 0 } })
  assert.equal(nextTab(t), 'requests')
  assert.equal(actionFor(t), 'Verify delivery')
  const booked = ticket(['sent', 'draft'], { booking: { state: 'sent' } })
  assert.equal(actionFor(booked), null)
  assert.equal(nextTab(booked), 'plan')
  assert.equal(actionFor({ ...booked, review: true }), 'Review assignment')
  assert.equal(actionFor({ ...booked, booking: { state: 'failed' } }), 'Check booking')
})
