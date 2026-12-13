import { randomUUID } from 'node:crypto'

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

export function shopEmail(ticket: string, shop: string, message: string, quoteUrl?: string) {
  const title = quoteUrl ? 'Repair estimate request' : 'Repair booking confirmation'
  const note = quoteUrl ? 'Open this private link on the computer running Bayline. It expires in seven days or when the repair is booked.'
    : 'Please let us know if the appointment times change.'
  const button = quoteUrl ? '<p style="margin:24px 0"><a style="display:inline-block;padding:14px 22px;border-radius:8px;color:#fff;background:#087466;font-weight:bold;text-decoration:none" href="' +
    escape(quoteUrl) + '">Submit or update quote &rarr;</a></p>' : ''
  const content = escape(message).replace(/\r?\n/g, '<br>')
  return '<!doctype html><html lang="en"><body style="margin:0;padding:20px 10px;background:#f1f5f5;font:15px/1.55 Arial,sans-serif;color:#193235">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" align="center" style="max-width:580px;margin:auto;border:1px solid #dce6e6;border-radius:12px;background:#fff">' +
    '<tr><td style="background:#11483e;color:white;border-radius:12px 12px 0 0;padding:18px 26px"><b style="font-size:21px">Bayline</b>' +
    '<span style="color:#bce7df"> &nbsp; Fleet maintenance</span></td></tr>' +
    '<tr><td style="padding:26px;overflow-wrap:anywhere"><b style="color:#087466;font-size:12px;letter-spacing:1px">TICKET #' + escape(ticket) +
    '</b><h1 style="font-size:22px;line-height:1.25;margin:8px 0 20px">' + title + '</h1>' +
    '<p>Hello ' + escape(shop) + ' team,</p><div>' + content + '</div>' + button +
    '<p style="margin:20px 0 0;color:#50666a;font-size:13px">' + note + '</p></td></tr>' +
    '<tr><td style="border-top:1px solid #e3eaea;color:#50666a;font-size:12px;padding:15px 26px">Bayline Fleet Dispatch &nbsp; | &nbsp; Test message</td></tr></table></body></html>'
}

function part(type: string, body: string) {
  return ['Content-Type: text/' + type + '; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    ...(Buffer.from(body).toString('base64').match(/.{1,76}/g) ?? []), '']
}

export function messageParts(text: string, html?: string) {
  if (!html) return part('plain', text)
  const boundary = 'bayline-' + randomUUID()
  return ['Content-Type: multipart/alternative; boundary="' + boundary + '"', '',
    '--' + boundary, ...part('plain', text), '--' + boundary, ...part('html', html), '--' + boundary + '--', '']
}
