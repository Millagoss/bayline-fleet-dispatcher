import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, MessageCircleQuestion, ShieldAlert } from 'lucide-react'
import { api, type ReportReceipt, type Ticket } from './api'

type Selection = { choices: number[]; other: boolean; text: string }

function hasAnswer(s: Selection) {
  return s.choices.length > 0 || s.other
}

export function DriverReceipt({ receipt, reset }: { receipt: ReportReceipt; reset: () => void }) {
  const { id, followup } = receipt
  const [step, setStep] = useState(0)
  const [selections, setSelections] = useState<Selection[]>(() =>
    followup?.questions.map(() => ({ choices: [], other: false, text: '' })) ?? [])
  const item = followup?.questions[step]
  const current = selections[step]
  const last = step === selections.length - 1
  const invalid = current?.other && !current.text.trim()
  const count = selections.filter(hasAnswer).length
  const questionTitle = useRef<HTMLHeadingElement>(null)
  function select(change: Partial<Selection>) {
    setSelections(previous => previous.map((s, i) => i === step ? { ...s, ...change } : s))
  }
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [closed, setClosed] = useState(!followup)
  const [answered, setAnswered] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [closed])
  useEffect(() => { if (step > 0) questionTitle.current?.focus() }, [step])

  async function finish(skipAll = false) {
    if (!followup || pending) return
    const answers = selections.map(s => {
      if (skipAll || !hasAnswer(s)) return null
      return { choices: s.choices.length ? s.choices : undefined, other: s.other ? s.text.trim() : undefined }
    })
    setPending(true)
    setError('')
    try {
      await api('report/' + encodeURIComponent(id) + '/clarify', { answers }, followup.token)
      setAnswered(answers.some(a => a !== null))
      setClosed(true)
    } catch (e) {
      if (skipAll || !count) setClosed(true)
      else setError(e instanceof Error ? e.message : 'Unable to save your answers. Your original report is saved.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="card stack" role={closed ? "status" : undefined} data-ticket={closed ? id : undefined}>
      <div className="row">
        <span className="publicIcon"><CheckCircle2 /></span>
        <div>
          <h1 tabIndex={-1} ref={heading}>{answered ? 'Details added' : 'Report received'}</h1>
          <p className="dim">Van 07 · Ticket #{id}</p>
        </div>
      </div>
      <div className="warning alert">
        <ShieldAlert />
        <p><b>Van 07 is on hold.</b> Contact dispatch and wait for clearance before using it.</p>
      </div>
      {followup && item && !closed ? (
        <form className="stack clarify" onSubmit={e => {
          e.preventDefault()
          if (pending || invalid) return
          if (last) void finish()
          else setStep(step + 1)
        }}>
          <div>
            <div className="between">
              <span className="eyebrow row"><MessageCircleQuestion />
                {followup.source === 'Gemini' ? 'Selected by Gemini' : followup.source === 'Demo' ? 'Demo' : 'Follow-up'}
              </span>
              <strong aria-live="polite">Question {step + 1} of {selections.length}</strong>
            </div>
            <progress value={step + 1} max={selections.length} aria-label="Question progress" />
            <h2 id="prompt" tabIndex={-1} ref={questionTitle}>{item.question}</h2>
            <p className="dim">Select all that apply. Only share what you already noticed.</p>
          </div>
          <fieldset key={step} aria-labelledby="prompt" disabled={pending}>
            {item.options.map((option, i) => (
              <label key={option}>
                <input type="checkbox" name="observation" checked={current.choices.includes(i)}
                  onChange={e => select({ choices: e.target.checked ? [...current.choices, i] : current.choices.filter(id => id !== i) })} />
                {option}
              </label>
            ))}
            <label>
              <input type="checkbox" name="observation" checked={current.other} onChange={e => select({ other: e.target.checked })} />
              Other · Describe in your own words
            </label>
            {current.other && (
              <textarea aria-label="Your observation" rows={2} maxLength={320} required placeholder="What did you notice?"
                value={current.text} onChange={e => select({ text: e.target.value })} />
            )}
          </fieldset>
          {error && <p className="warning" role="alert">{error}</p>}
          <div className="row">
            {step > 0 && <button type="button" disabled={pending} onClick={() => setStep(step - 1)}><ArrowLeft /> Back</button>}
            <button type="submit" className="primary" disabled={pending || invalid}>
              {pending ? 'Saving…' : last ? count ? 'Send answers' : 'Finish without answers' : hasAnswer(current) ? 'Next' : 'Skip question'}
              <ArrowRight />
            </button>
          </div>
          {step === 0 && !count && <button type="button" className="skipAll" disabled={pending} onClick={() => void finish(true)}>Skip all questions</button>}
          {hasAnswer(current) && <button type="button" className="skipAll" disabled={pending} onClick={() => select({ choices: [], other: false, text: '' })}>Clear selections</button>}
        </form>
      ) : (
        <>
          <div>
            <h3>What happens next?</h3>
            <p>The fleet owner can now review your report and request repair quotes. You can close this tab.</p>
          </div>
          <button onClick={reset}>Report another issue</button>
        </>
      )}
    </div>
  )
}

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
