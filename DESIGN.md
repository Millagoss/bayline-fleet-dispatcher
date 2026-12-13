# Bayline solution design

## The decision

A small HVAC contractor has a van in the shop and a customer expecting a crew tomorrow. The dispatcher needs to answer two questions. Which repair should the owner approve? Which van can cover the job?

The cheapest quote may leave the crew without a vehicle. Conversely, paying for a rush repair can waste money when another van is free. Bayline keeps the job, quotes, transport costs and available spare on one ticket. A dispatcher can change one assumption and see how the plan changes before committing to a shop.

## How the work is divided

| Priority | Work | Owner control |
| --- | --- | --- |
| Critical | Record the report and hold the vehicle before any model call. Ask for observations and summarize them. | Review the original report, answers and safety flags. |
| Critical | Prepare nearby shop requests and compare returned quotes with the next job. | Confirm location, edit or remove drafts, verify costs and approve each send. |
| Critical | Check coverage and calendar conflicts, reserve the repair slot and send confirmation. | Verify driver availability and approve the specific plan. |
| Proactive | Flag outstanding requests after 24 hours and jobs nearing their dispatch deadline. | Follow up with a shop or arrange other coverage. |
| Later | Preventive service, recall verification, production sign-in, inbox monitoring and repair close-out. | Separate release authorization is required before a vehicle returns to use. |

## A worked example

A new demo report starts Wednesday at noon in New York. Van 07 is on hold. Thursday’s customer visit starts at 11 am. With one hour for preparation, the latest useful pickup is 10 am. The example assumes a $500 loss for missing the visit.

| Offer | Repair | Transport | Pickup | With Van 12 busy | With Van 12 available |
| --- | ---: | ---: | --- | --- | --- |
| Metro Fleet Care | $260 | $15 | Thursday 8 am | $275, eligible after clearance | $275 |
| City Garage | $215 | $40 | Friday noon | $755 including loss, blocked | $255 using Van 12 |

City Garage saves $20 with an available spare and zero transfer cost. Change only its transport to $70 and the total becomes $285. Metro now saves $10. These are illustrative estimates. A driver or dispatcher must verify real availability, transport and clearance.

Bayline compares eligible plans by total cost, breaking ties by earlier pickup. Total cost includes repair, transport and any transfer cost. An uncovered plan displays potential loss and stays blocked. Missing transport amounts are excluded and should be checked before booking.

## Architecture and data flow

```mermaid
flowchart LR
  D[Driver form] --> A[Fastify API]
  O[Owner dispatch board] <--> A
  S[Shop quote form] <--> A
  A <--> T[(SQLite tickets and history)]
  A --> G[Gemini]
  A --> P[Photon and OpenStreetMap]
  A --> R[Coverage and cost rules]
  R --> O
  A --> M[Gmail]
  A --> C[Google Calendar]
  F[Minute timer] --> T
```

1. **Intake.** The React driver form accepts a report, optional location and urgency. The server persists the report and hold first. In live mode Gemini helps choose three to five questions, summarize answers and draft the request. The driver may select several observations or add a note. Local templates keep intake available when the model fails.
2. **Shop selection.** Demo mode uses fictional shops. In live mode the owner checks the location before searching. Photon receives the location and returns OpenStreetMap listings. Bayline filters named repair shops within 16 km, sorts them by distance and prepares up to two drafts on the first search of an untouched ticket. The owner can remove unsent drafts or add more shops. Each estimate uses $5 per straight-line kilometre. A real transport quote can replace it.
3. **Offers.** An approved email contains a private link for one request. A shop can revise its price, pickup, drop-off and conditions for seven days or until booking. An owner can also paste a reply, review the extracted fields and save it. Gmail access is send-only. Map listings never determine recipients.
4. **Decision and booking.** The server checks the reviewed ticket version, recalculates coverage and checks live calendar availability. It records each approved action before the external call. Calendar and confirmation email have separate outcomes. A failed confirmation can be retried without creating another appointment. Uncertain sends need owner verification.
5. **Follow-up.** A local timer checks every minute and on startup. An unanswered request gets an owner alert after 24 hours. The default decision deadline is four hours before the job or 24 hours after a report with no job. Repeated checks avoid duplicate reminders.

## Review the implementation

| Responsibility | Source |
| --- | --- |
| Driver and shop forms | [DriverReport.tsx](web/src/driver/DriverReport.tsx), [DriverReceipt.tsx](web/src/driver/DriverReceipt.tsx), [ShopReply.tsx](web/src/shop/ShopReply.tsx), [QuoteFields.tsx](web/src/shared/QuoteFields.tsx) |
| Owner workflow | [Board.tsx](web/src/owner/Board.tsx), [Nearby.tsx](web/src/owner/Nearby.tsx), [Requests.tsx](web/src/owner/Requests.tsx), [RepairPlan.tsx](web/src/owner/RepairPlan.tsx) |
| HTTP validation and persistence | [app.ts](backend/src/app.ts), [models.ts](backend/src/domain/models.ts), [store.ts](backend/src/infrastructure/store.ts) |
| Request lifecycle and ranking | [workflow.ts](backend/src/dispatch/workflow.ts), [decision.ts](backend/src/domain/decision.ts), [followup.ts](backend/src/dispatch/followup.ts) |
| External services | [gemini.ts](backend/src/integrations/gemini.ts), [nearby.ts](backend/src/integrations/nearby.ts), [actions.ts](backend/src/dispatch/actions.ts), [providers.ts](backend/src/integrations/providers.ts) |

## Operating boundaries

This prototype runs locally for a single owner, one next job and one spare. Demo mode simulates providers. Live mode uses owner-configured Google credentials, approved test inboxes and an owned calendar. Signed links open on the host computer. Keep credentials and databases outside version control. A calendar reservation records a repair plan. It cannot release a held vehicle.
