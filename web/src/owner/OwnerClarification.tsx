import { MessageCircleQuestion } from 'lucide-react'
import type { Ticket } from '../shared/api'

export function OwnerClarification({ ticket }: { ticket: Ticket }) {
  const detail = ticket.clarification
  if (!detail?.answer) return <p className="report">{ticket.summary} <small>· {ticket.source}</small></p>
  const generated = ticket.source === 'Gemini · Driver follow-up'
  const observations = detail.questions?.map(item => item.response).filter(Boolean).join(' • ') || detail.answer
  return (
    <div className="driverNote">
      <h3><MessageCircleQuestion />{generated ? 'Gemini summary' : 'Report summary'}</h3>
      <p>{ticket.summary}</p>
      {!generated && <p><b>Driver observations</b> · {observations}</p>}
      <details>
      <summary>View driver answers</summary>
      {detail.questions ? detail.questions.map(item => item.response && (
        <div key={item.question}><p>{item.question}</p><strong>{item.response}</strong></div>
      )) : <><p>{detail.question}</p><strong>{detail.answer}</strong></>}
      </details>
      {detail.concern && <small>Flagged for review · {detail.concern}</small>}
      {ticket.shops.some(s => s.sent && !s.draft.includes(detail.answer!)) &&
        <small>Check earlier messages. This detail may need to be shared with the shop.</small>}
    </div>
  )
}
