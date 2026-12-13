# Bayline · Fleet maintenance dispatcher

A one-day MVP for a small HVAC fleet. The owner can see whether a repair quote protects the next customer job, move that job to an available spare and approve one repair. The driver, shop and owner use separate screens.

**Start with the local demo.** No API keys, Google account or cloud deployment are needed. For the full decision logic and architecture, see [Solution design](DESIGN.md).

| Thursday's 11 am customer visit | Recommended shop | Why |
| --- | --- | --- |
| No spare van | Metro Fleet Care · $275 | Pickup is early enough to prepare Van 07, subject to clearance. |
| Van 12 can cover the visit | City Garage · $255 | A later pickup saves $20 with the spare available. |
| City Garage transport rises to $70 | Metro Fleet Care · $275 | The new transport cost makes City Garage $10 more expensive. |

## Run Bayline

Use Node.js 24 or later and pnpm 11. Run these commands from the repository root.

```powershell
pnpm --dir web install --frozen-lockfile
pnpm --dir backend install --frozen-lockfile
pnpm --dir web run build
pnpm --dir backend run build
pnpm --dir backend start
```

Open [Bayline](http://127.0.0.1:8001/). For the example above, choose **Driver form** and submit a new report. The initial board also includes a separate comparison without transport costs. Run each mode in its own terminal and use the exact URL shown below.

| Mode | Command | Where to open it | Data |
| --- | --- | --- | --- |
| Local demo | `pnpm --dir backend start` | [127.0.0.1:8001](http://127.0.0.1:8001/) | `data/node-demo/demo.sqlite` |
| Live Google test | `pnpm --dir backend run start:live` | [127.0.0.1:8000](http://127.0.0.1:8000/) | `data/live.sqlite` |

Demo mode uses local sample data and simulates all Google actions. No email leaves the app.

Live mode needs the settings below. Run one live process under the account with access to the credentials. Each mode has its own sign-in cookie and signed links. Restarting requires a new sign-in. Rebuild the client after changing React and rebuild and restart the backend after changing TypeScript.

## Validate changes

The automated tests use isolated databases and simulated Google responses.

```powershell
pnpm --dir backend run check
pnpm --dir backend test
node --test web/tests/navigation.test.mjs
```

## Sample ticket without transport

Demo mode uses fictional data. It makes no external calls. The clock starts on a Wednesday at noon in New York and continues across restarts. The demo signs in locally without a password. Keep demo mode on loopback. Anyone with access to an unprotected demo can view the board.

1. Open **Van 07**. The job runs Thursday from 11 am to 1 pm. Allow one hour for prep after pickup. The owner must still verify safety clearance before the van returns to service.
2. Compare Oak Street’s $180 repair, ready Friday at noon, with Metro’s $260 repair, ready Thursday at 8 am. With Van 12 busy, Oak Street risks a $500 missed visit. Its estimated total is $680. Metro covers the job for $260.
3. Change **Backup van** to **available**. Oak Street now saves $80 by assigning Van 12. Edit the schedule using the pencil. A $30 transfer makes Oak Street’s total $210. At $80, the earlier pickup wins the tie.
4. Set the spare to busy and move the job to Thursday at 8 am. Both plans miss the prep cutoff. Booking is blocked. Restore the start time to 11 am.
5. Choose **Review booking**, verify the slot and driver, then approve. Inspect the event and confirmation in the booking details. Check **History**. Booking locks the shop links and leaves the safety hold in place. Changing the job afterward raises a review flag.
6. Open **Van 03** for an overdue example. **Run check** uses the same logic as the minute timer. A repeated check creates no duplicate reminders. The decision deadline is four hours before the job, or 24 hours after a report without a scheduled job. Each unanswered request gets its own owner alert after 24 hours.

## Nearby shops and transport

In demo mode, start a new report and open **Shop requests**. Bayline prepares drafts for the two closest shops to the fictional Riverside depot. Metro Fleet Care is 3 km away ($15 transport) and City Garage is 8 km away ($40). Each request needs approval. Choose **Remove** to discard an unsent draft. Existing links stay with their original shops.

In live mode, review the location and choose **Find nearby shops**. On an untouched ticket, the first successful search prepares drafts for up to two nearest results. With no matches, try another area or add a shop manually. Later searches preserve your choices. Additional live requests reuse the approved test inboxes in rotation. A shop listing never supplies the email recipient.

For the comparison above, submit Metro’s $260 quote for Thursday at 8 am and City Garage’s $215 quote for Friday at noon. Make Van 12 available and City Garage leads at $255. Open **Transport costs**, enter $70 for City Garage and leave Metro at $15. Save to see Metro win by $10. A saved change requires a new review. Booking confirmations show only the repair price.

Before booking, try a third quote. Choose **Find nearby shops**, then **Add shop** for Oak Street Auto. Approve its simulated email and submit the $165 quote. With $75 transport and Thursday morning pickup, it leads at $240.

Live mode accepts an optional public landmark and city or latitude, longitude. The driver can opt in to device location. The owner reviews the search area before running a lookup. Only the location goes to [Photon](https://github.com/komoot/photon) using [OpenStreetMap data](https://www.openstreetmap.org/copyright). Public service availability and listings vary. Results are cached in memory for 15 minutes. Confirm the matched place and contact details. Map listings never replace the approved test recipients.

The app shows up to eight named shops within 16 km returned by the provider. Estimates use straight-line distance rounded to 0.1 km at an illustrative $5/km. They exclude road routing, travel time and pickup fees. Override the total with an actual transport quote. Unset costs are excluded. A manual shop and its costs can also be entered without using the map. Demo mode uses fictional distances and makes no map requests.

## Try a fresh report

- On the owner board, **Driver form** opens a separate tab. Enter symptoms for Van 07 and send the report. The app saves the report and hold before requesting any AI summary. The QR points to the same form on this computer. A phone cannot reach a loopback URL.
- After the ticket and hold are saved, Gemini selects 3–5 questions about missing observations from a reviewed list using the same call that prepares the draft. Demo mode and the offline fallback choose questions locally. The mechanic confirms the diagnosis.
- Select all that apply for each question. You can also check **Other** to add a detail, or skip. **Back** lets you revise your choices. Only **Send answers** adds your observations to the ticket and unsent drafts. Answers close after one hour or on booking. A response cannot release a hold or send email.
- Live mode sends the original report and submitted answers to Gemini once more for the owner summary. Demo mode and the fallback show a compact list of observations. **View driver answers** reveals the exact responses. The summary cannot change safety flags or shop emails.
- The blue driver tab stays on the receipt. Return to the owner tab and choose **Review requests** on the incoming report. Browser tabs share the current sign-in. Use a separate browser profile to test access boundaries on this computer.
- On the board, select the new ticket. Find shops or add a contact if needed. Review and approve each email separately.
- In live mode, open each **Repair estimate** email in the configured test inbox on the computer running Bayline. The subject identifies the shop and ticket. Follow the private link or copy it into your browser. In demo mode, choose **Open simulated email** and **Submit or update quote** instead. No demo email leaves the app.
- Submit a future drop-off, pickup, price and conditions. Use the date displayed in the app. Revise until booking or seven-day expiry. The board refreshes every five seconds.
- Alternatively choose **Paste reply** on that request. Enter the original message, review the extracted fields or fill them manually, then confirm. Demo mode always uses manual entry. Replies clear the corresponding owner alert. The MVP does not monitor an inbox.
- For a second booking, choose an interval outside the first event. The dedicated repair calendar treats overlapping events as busy. To restart the sample from scratch, stop the server, move `data/node-demo/demo.sqlite` to a private backup location and restart. This creates a fresh sample database and invalidates previous demo links.

## Enable a controlled Google test

A working installation can continue using its existing `.env`, `data/google-client.json`, `data/token.json` and `data/live.sqlite`. Skip setup when these files are already configured. Keep them private. Stop the live server before taking an access-restricted backup of its database.

1. For a fresh installation, run `pnpm --dir backend run setup:google` and open [Google setup](http://127.0.0.1:8765/). The local helper expires after an hour. It creates `.env` from `.env.example` if needed and refuses to overwrite existing credentials.
2. Use a Google project without billing and a model available to your account on the free tier. Enter a Gemini key to test it on a fictional report. Without a key the app uses templates and manual quote entry. Fleetio is a market reference only.
3. Enable Gmail and Calendar APIs, add your test account to the consent screen and select the Desktop OAuth client JSON. Sign in to allow sending mail and managing events on calendars you own. Stop the helper after setup. If authorization expires, stop the live server, move the old token to a private backup location and rerun setup.
4. In `.env`, set a unique `OWNER_PASSWORD` of at least 12 characters, `TEST_INBOXES` to two distinct comma-separated addresses you control, `CALENDAR_ID` to an owned test calendar and `BASE_URL=http://127.0.0.1:8000`. The calendar defaults to primary. Set `DISPATCH_MODE=live` and start the live command above.
5. Use fictional data and check the recipient and calendar before approving. Live actions send actual mail and create actual events. For an uncertain delivery, check Sent mail before marking it sent or unsent. Retrying a confirmation preserves the event. A Calendar retry checks for the original event ID first.

## Engineering notes

Start with [main.tsx](web/src/main.tsx) for the browser and [app.ts](backend/src/app.ts) for the HTTP server.

| Folder | Responsibility |
| --- | --- |
| [web/src/driver](web/src/driver) | Driver report, location and follow-up questions |
| [web/src/owner](web/src/owner) | Dispatch board, quote requests, transport and booking approval |
| [web/src/shop](web/src/shop) | Private quote form for a repair shop |
| [web/src/shared](web/src/shared) | Typed API client, quote fields and branding |
| [backend/src/domain](backend/src/domain) | Data types, validation, time and repair ranking |
| [backend/src/dispatch](backend/src/dispatch) | Ticket workflow, clarification, approval and reminders |
| [backend/src/integrations](backend/src/integrations) | Gemini, Gmail, Calendar, shop discovery and email templates |
| [backend/src/infrastructure](backend/src/infrastructure) | SQLite storage and session checks |

- The model may summarize a report, draft a message, extract a reply or explain a computed plan. It cannot release a hold, select recipients, override coverage or book.
- The scope is a local, single-owner prototype. It conservatively holds every reported vehicle for review. Physical return to service stays outside this workflow. No production identity system, public deployment, automatic inbox polling or paid fleet software is included. Reminders run while the server is on and catch up at startup. Avoid sharing private URLs, reports or tokens.
