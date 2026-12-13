import { z } from 'zod'
import { safetyReasons } from '../domain/decision.js'
import { record } from './followup.js'
import { RequestError, type Clarification, type ClarificationReply, type Ticket } from '../domain/models.js'
import { hour, instant } from '../domain/time.js'

// Gemini selects observations. Only reviewed wording and options reach the driver.
function prompt(question: string, ...options: string[]) {
  return { question, options }
}

export const questions = {
  noiseLocation: prompt('Where did the sound seem to come from?', 'Front left', 'Front right', 'Rear', 'Under the hood', 'Under the van'),
  noiseTiming: prompt('What was happening when you heard the sound?', 'Slowing down', 'Turning', 'Speeding up', 'Going over bumps', 'Idling'),
  sound: prompt('What did the noise sound like?', 'Grinding', 'Squealing', 'Rattling', 'Knocking', 'Hissing'),
  braking: prompt('How did the brake pedal feel when you stopped?', 'Brake pedal felt soft or sank', 'Brake pedal was hard to press', 'Brake pedal pulsed', 'Felt normal'),
  stopping: prompt('How did the stopping distance compare with usual?', 'Longer than usual', 'Shorter than usual', 'About the same'),
  steering: prompt('When did the van pull to one side?', 'Only when braking', 'While going straight', 'While turning', 'While accelerating'),
  handling: prompt('How did the steering feel?', 'Heavier than usual', 'Loose', 'Shaky', 'Felt normal'),
  warning: prompt('Which dashboard warning did you notice?', 'Brake or ABS', 'Engine', 'Temperature warning', 'Oil pressure', 'Battery', 'No warning noticed'),
  light: prompt('How did the warning light behave?', 'Stayed on', 'Flashed', 'Came on and went away'),
  leak: prompt('Where did you notice the fluid?', 'Under the front', 'Under the middle', 'Under the rear', 'Near a wheel', 'Inside the cab'),
  fluid: prompt('What did the fluid look like?', 'Clear', 'Dark or oily', 'Red or pink', 'Green or yellow'),
  smell: prompt('What did the smell remind you of?', 'Fuel', 'Burning rubber', 'Burning oil', 'Something sweet', 'Exhaust'),
  smoke: prompt('Where did you see smoke or steam?', 'Under the hood', 'From the exhaust', 'Near a wheel', 'Inside the cab'),
  vibration: prompt('Where did you feel the vibration most?', 'Steering wheel', 'Brake pedal', 'Seat or floor', 'Whole van'),
  starting: prompt('What happened the last time you tried to start the van?', 'No sound', 'Clicking', 'Engine turned over without starting', 'Started and stalled'),
  power: prompt('What did you notice about the lights or electrical equipment?', 'Dim lights', 'Flickering', 'No power', 'Everything looked normal'),
  airflow: prompt('What came out of the vents?', 'No air', 'Weak airflow', 'Warm air only', 'Cold air only', 'Airflow came and went'),
  tire: prompt('What did you notice about the tire?', 'Looked low or flat', 'Visible damage', 'Pressure warning only', 'Uneven wear'),
  speed: prompt('How fast were you going when it happened?', 'Stationary', 'Parking speed', 'City traffic speed', 'Highway speed'),
  onset: prompt('When did you first notice the problem?', 'This trip', 'Earlier today', 'In the past week', 'More than a week ago'),
  frequency: prompt('How often did you notice it?', 'Once', 'Occasionally', 'Every time', 'Constantly'),
  change: prompt('How has the problem changed since you first noticed it?', 'Getting worse', 'About the same', 'Comes and goes', 'Only happened once'),
  context: prompt('What was happening just before the issue began?', 'Starting the van', 'Idling', 'Driving', 'Slowing down', 'Parked with the engine off'),
  symptoms: prompt('What stood out most?', 'Unusual noise', 'Vibration', 'Smell or fluid', 'Dashboard warning', 'Loss of power'),
}
type Choice = keyof typeof questions
export const questionSet = z.array(z.enum(Object.keys(questions) as [Choice, ...Choice[]]))
  .min(3).max(5).refine(keys => new Set(keys).size === keys.length)

function fallback(report: string): Choice[] {
  const keys = new Set<Choice>()
  if (/noise|grind|rattl|squeal|knock|sound|hiss/i.test(report)) {
    if (!/front|rear|wheel|under the hood/i.test(report)) keys.add('noiseLocation')
    if (!/grind|rattl|squeal|knock|hiss/i.test(report)) keys.add('sound')
    if (!/brak|stop|turn|bump|accelerat|idl/i.test(report)) keys.add('noiseTiming')
  }
  if (/brak|stopping|when I stop/i.test(report)) {
    keys.add('braking')
    if (!/pull|longer to stop/i.test(report)) keys.add('stopping')
  }
  if (/steer|pulls?/i.test(report)) keys.add('handling')
  if (/smell|odor/i.test(report)) keys.add('smell')
  if (/fluid|leak|puddle/i.test(report)) keys.add('leak').add('fluid')
  if (/vibrat|shak/i.test(report)) keys.add('vibration').add('speed')
  if (/\bstart(?:ing|er|s)?\b|ignition|battery|crank/i.test(report)) keys.add('starting').add('power')
  if (/vent|airflow|air condition|\ba\/?c\b/i.test(report)) keys.add('airflow')
  if (/smoke|steam/i.test(report)) keys.add('smoke')
  if (/tyre|tire|flat/i.test(report)) keys.add('tire')
  if (/warning|dashboard|light came on/i.test(report)) {
    if (!/engine|battery|oil|abs|brak|temperature/i.test(report)) keys.add('warning')
    keys.add('light')
  }
  if (!keys.size) keys.add('symptoms').add('context')
  const count = Math.min(5, keys.size + 2)
  if (!/today|yesterday|this (morning|trip)|ago/i.test(report)) keys.add('onset')
  if (!/every time|always|once|constant/i.test(report)) keys.add('frequency')
  keys.add('change').add('context').add('speed')
  return [...keys].slice(0, count)
}

export function ask(report: string, demo: boolean, choices?: Choice[]): Clarification {
  const selected = choices && questionSet.safeParse(choices)
  const keys = selected?.success ? selected.data : fallback(report)
  return {
    questions: keys.map(key => ({ ...questions[key] })),
    source: selected?.success ? 'Gemini' : demo ? 'Demo' : 'Template',
  }
}

function resolveAnswers(detail: Clarification, reply: ClarificationReply) {
  if (!detail.questions && 'answer' in reply) return { answer: reply.answer, observations: [reply.answer] }
  if (!detail.questions || !('answers' in reply) || detail.questions.length !== reply.answers.length) {
    throw new RequestError(422, 'The answers do not match this report.')
  }
  const observations = detail.questions.map(({ options }, index) => {
    const value = reply.answers[index]
    if (value === null) return null
    const selected = typeof value === 'number' ? [value] : 'choices' in value ? value.choices : []
    if (selected.some(i => i >= options.length)) throw new RequestError(422, 'Choose a listed answer or use Other.')
    const labels = options.filter((_, i) => selected.includes(i))
    if (typeof value !== 'number' && value.other) labels.push(value.other)
    return labels.join(' · ')
  })
  const lines = detail.questions.flatMap(({ question }, i) => observations[i] ? [question + '\n' + observations[i]] : [])
  return { answer: lines.join('\n\n') || null, observations }
}

export function clarify(ticket: Ticket, reply: ClarificationReply, now: number) {
  const detail = ticket.clarification
  if (!detail || now >= instant(ticket.opened) + hour || ticket.booking) {
    throw new RequestError(410, 'These questions have closed. Your report is saved. Contact dispatch with any updates.')
  }
  const { answer, observations } = resolveAnswers(detail, reply)
  if (detail.answer !== undefined) {
    if (detail.answer === answer) return
    throw new RequestError(409, 'These questions have already been answered.')
  }
  detail.answer = answer
  detail.questions?.forEach((item, i) => { item.response = observations[i] })
  if (!answer) {
    record(ticket, now, 'Driver', 'Skipped the optional questions.')
    return
  }
  // Never flag the words of the questions as driver observations.
  const reason = safetyReasons(observations.filter(Boolean).join('\n'))
  if (reason.length) {
    detail.concern = reason.join(' · ')
    if (ticket.hold === 'Pending safety review') ticket.hold = reason[0]
  }
  const note = detail.question ? detail.question + '\n' + answer : answer
  for (const shop of ticket.shops) {
    if (shop.state === 'draft') shop.draft += '\n\nDriver follow-up:\n' + note
  }
  ticket.version++
  record(ticket, now, 'Driver', 'Added details to the report.' + (detail.concern ? ' Hold review · ' + detail.concern : ''))
}
