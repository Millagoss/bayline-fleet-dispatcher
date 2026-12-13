import { ArrowRight, Mail } from 'lucide-react'

type Message = {
  id: string
  name: string
  recipient: string
  body: string
  link?: string | null
  booking?: boolean
}

export function MailPreview({ id, name, recipient, body, link, booking }: Message) {
  return <article className="mailPreview">
    <div className="envelope">
      <span>To</span><b>{recipient || 'Add a recipient'}</b>
      <span>Subject</span><strong>{booking ? 'Booking' : 'Repair estimate · ' + name} · {id}</strong>
    </div>
    <div className="stationery">
      <div className="masthead"><Mail /><strong>Bayline</strong> Fleet maintenance</div>
      <div className="mailBody">
        <span className="eyebrow">Ticket #{id}</span>
        <h3>{booking ? 'Repair booking confirmation' : 'Repair estimate request'}</h3>
        <p>Hello {name} team,</p>
        <p className="preserve">{body}</p>
        {!booking && (link ?
          <a className="button primary" href={link}>Submit or update quote <ArrowRight /></a> :
          <span className="sampleCTA">Submit or update quote <ArrowRight /></span>)}
        <small>{booking ? 'Please let us know if the appointment times change.' :
          'Open this private link on the computer running Bayline. It expires in seven days or when the repair is booked.'}</small>
      </div>
      <footer>Bayline Fleet Dispatch &nbsp; | &nbsp; Test message</footer>
    </div>
  </article>
}
