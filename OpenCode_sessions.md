# OpenCode session prompts

- Session: `ses_d970be164ffeVwnOEZTehw8n01`
- Title: Scaffold FastAPI claims backend
- Directory: `D:/Acko`
- Started: 2026-12-12 12:02:38 local time
- Prompts: 48 (in the order submitted)

Every prompt below is copied verbatim from the session database, including typos and line breaks.

## 1. 12:02:39

````text
Create a FastAPI backend in backend/ for a car-insurance claims app.
Runs on port 8000. Enable CORS for http://localhost:3000 and http://localhost:3001.
Use SQLite (file backend/claimdesk.db) with the standard sqlite3 module
The data files are in data/: policies.json, garages.json, seed_claims.json.
Add requirements.txt and a /api/health endpoint.
Keep it minimal. Don't build any business logic yet.
````

## 2. 12:11:31

````text



Lookread data/policies.json and data/garages.json. Use the fields and IDs in those files to create the policies and garages tables in backend/claimdesk.db using Python’s built-in sqlite3. Store the nested vehicle object as JSON text.

Load both tables at startup and make sure restarting the backend doesn’t create duplicate rows. If the backend already has database setup, extend it. Leave claims, audit logs, outbox, and reset for later.

Start the backend, verify /api/health still returns 200, and report how many policies and garages were loaded.
````

## 3. 12:18:31

````text
 Make a Agent.md file and add instructions -  Do not execute any git commands. Constraint to prompt only, in case some requirements ask user for more details
````

## 4. 12:21:20

````text
Are the tabeles Created. claims (with estimate, docs and declarations stored as JSON, plus status, flags, payout, reasons, reminders_sent and
    last_reminder_at), outbox and audit_log.
 Make POST /api/admin/reset drop all tables and reload all three seed files.
 Remove the _migrate 
````

## 5. 12:25:42

````text
engine.py has no database or HTTP code. It takes a claim, its policy, its garage and the other claims on that policy, and returns status,
flags, payout, missing documents, notifications and a list of reasons.
 Do it in this order: car age, then depreciation, then payout, then flags, then R1–R8.
 Write the reason strings as you go. The ops screen needs them and they help  debug.
````

## 6. 12:32:18

````text
wire up the missing endpoints
 post /api/claims: load the policy, garage and other claims on the same policy. Return a 400 if the policy or garage doesn't exist. Call
     evaluate_claim. Save the claim with its result and reasons, write the notifications to the outbox and add an audit entry. Return the 6 contract fields.
````

## 7. 12:48:23

````text
In main.py add two endpoints:
GET /api/garages: return all garages from the database, with network as true/false.
 POST /api/policies/lookup with body {policy_no, reg_no}: find the policy, and match reg_no ignoring case, spaces and hyphens. If it doesn't
  match, return 404 with a friendly message. If it matches, return the policy and a list of its existing claims (id, type, incident date, status).
````

## 8. 12:50:58

````text
give the schema so that i can try it out
````

## 9. 12:52:28

````text
Add POST /api/claims/preview. It takes the same claim body as POST /api/claims, runs evaluate_claim, and returns the full result including
  reasons. It must NOT save anything to the database. Garage can be missing. Also Check the count of the claims, call preview and call again. The numbers must be same
````

## 10. 12:56:18

````text
Add
 get/api/claims: every claim with holder name, vehicle, garage name, network, status, flags, estimated payout, and hours since status_updated_at.
GET /api/claims/{id}: the claim plus its policy, garage, engine reasons, audit log and outbox messages. Return 404 if it doesn't exist.
  Check: /api/claims returns 13 claims, and /api/claims/CL-0115 shows about 57 hours in status.
````

## 11. 12:58:51

````text
Lets make the Ops part now.
  Add
  post/api/claims/{id}/status with body {status, note}. Only allow these moves:
     REJECT_RECOMMENDED -> REJECTED or MANUAL_REVIEW
     MANUAL_REVIEW or SENIOR_REVIEW -> APPROVED, REJECTED or DOCS_PENDING
     APPROVED or FAST_TRACK_APPROVED -> SETTLED
     Any other move returns 400. REJECTED needs a note.
     Update status and status_updated_at, write an audit_log row, and write a customer message to the outbox (APPROVED with amount, REJECTED with
  the reason, DOCS_MISSING).
  2. POST /api/claims/{id}/notes with body {note}: add an audit_log row only.
````

## 12. 13:03:55

````text
Add get/api/track/{id}?policy_no=   for customers. Return 404 if the policy number doesn't match the claim. Return the status, missing documents, payout estimate, documents, a timeline of status changes from the audit log, and customer messages from the outbox. Do not include internal notes or flag codes.
````

## 13. 13:07:55

````text

  Create two separate React Vite apps in the repo root: customer/ on port 3000 and ops/ on port 3001. Each has a single API_BASE constant set to http://localhost:8000. Keep them simple
  Check both start and each shows a page on its own port.
````

## 14. 13:12:08

````text
 In the customer app
build a "Find your policy" screen-  policy number + registration fields, calls /api/policies/lookup, shows a clear error if not found.
  2. a home screen: "Hi <name>", their car, their existing claims with status in plain English, and a "File a new claim" button.
````

## 15. 13:13:56

````text
 In the customer app, build "File a claim" as these steps
 What happened-  claim type as 4 big buttons (accident, theft, flood, glass), incident date (no future dates), description.
 Garage: list from /api/garages, with a "Cashless" badge on network garages.
 Documents and estimate: checklist of only the documents this claim type needs, and estimate lines (item, part type dropdown, amount).
````

## 16. 13:19:14

````text
 show a live panel that calls /api/claims/preview when inputs change "You'll get about ₹X", a
  plain-English line by line breakdown, missing documents, and a warning if the no-claim bonus at stake is more than the payout.
  Submit calls POST /claims and goes to the tracking page.
````

## 17. 13:24:22

````text
In the customer app, build the tracking page using /api/track/{id}. Show
 the status in plain English (never codes like DOCS_PENDING)
  a "What we need from you" box at the top if anything is needed
  a timeline of what happened
  "What happens next"
  messages we've sent them.
  Put the status to plain English text in one object so I can edit it.
````

## 18. 13:27:55

````text
In the ops app build the claims queue from /api/claims ,  a table with claim id, customer, type, status, flags, payout, garage, time in status.
  Filters as  status, flag, and "Needs action" (MANUAL_REVIEW, SENIOR_REVIEW, REJECT_RECOMMENDED). Sort by oldest first by default, or by payout. Also Highlight review claims waiting more than 48 hours in red. Clicking a row opens the detail.
````

## 19. 13:36:23

````text

  In the ops app, build the claim detail page from /api/claims/{id}:
  At the top, an "Engine decision" box showing the rule that fired and why.
 Payout breakdown, policy and vehicle, documents with ticks and crosses, estimate lines.
 Action buttons showing only the moves allowed from the current status. Reject asks for a reason. Approve shows the amount.
 A note box.
 A history list combining the audit log and outbox messages.
 After an action, refresh the page data.
````

## 20. 14:12:34

````text
 In the customer TrackClaim page:
  1. If status is DOCS_PENDING, show a checkbox for each missing document and a "I've sent these" button that calls POST
  /api/claims/{id}/documents with {policy_no, documents}. Reload after.
  2. If status is CUSTOMER_CONFIRMATION_PENDING, show the payout vs the no-claim bonus at stake, and two buttons: "Claim anyway" and "Withdraw and
  keep my bonus". They call POST /api/claims/{id}/ncb-decision with {policy_no, proceed: true/false}. Reload after.
  In the backend, allow ops to move DOCS_PENDING to MANUAL_REVIEW or REJECTED.
````

## 21. 14:16:24

````text
Remove "Total / other" from the customer part type dropdown.
  
````

## 22. 14:16:46

````text
In post /api/claims and /preview, return 400 if an estimate line has a part type not in: metal, plastic, rubber, fibreglass, glass, paint,
  labour (skip this check for theft claims).
````

## 23. 14:17:20

````text
 In the customer claim form step 1, add "A few quick questions": valid licence (yes/no), alcohol or drugs involved (yes/no), car used
  commercially (yes/no), and cause (collision, fire, flood, theft, mechanical breakdown, wear and tear). Send them as declarations in the same shape as practice_claims.json.
  After this one, run check_practice.py again and confirm it's still 7/7.
````

## 24. 14:20:30

````text
Add POST /api/admin/run-sla with body {"now": "..."}. Apply rules S1, S2, S3 from the rules doc, update the database, write outbox messages, and
  return {"actions": [{"claim_id", "action"}]}. Use the given now, not the clock.
  labour (skip this check for theft claims).
````

## 25. 14:24:11

````text
 Add post   /admin/run-sla with body {"now": "..."}. Apply rules S1, S2, S3 from the rules doc, update the database, write outbox messages, and
  return {"actions": [{"claim_id", "action"}]}. Use the given now, not the clock.
  Check after a reset it must return exactly CL-0111 REMINDER_SENT, CL-0113 AUTO_CLOSED and CL-0115 SLA_BREACH.
````

## 26. 14:25:09

````text
Write a READme.md using the template in Docs/readme.pdf: run commands, a Mermaid diagram, docs for every endpoint.
````

## 27. 14:28:40

````text
Read the Decision_log.md to implement the new website theme. This is the official acko website theme. use search web option for accuracy to theme
````

## 28. 14:31:20

````text
Read the Design.md to implement the new website theme. This is the official acko website theme. use search web option for accuracy to theme
````

## 29. 14:41:28

````text
apply the ACKO_new_logo.svg. this is the acko logo 
````

## 30. 14:48:22

````text
@image.png  remvoe this checker.py from the READme.md
````

## 31. 15:00:00

````text
read the /Docs pdf and check what all is missing in the current progress. List out things point wise
````

## 32. 15:13:02

````text
What are the available options of implementing level 3
````

## 33. 15:33:02

````text
how can we proceed with the Customer claim-filing assistant. dont implement just answer
````

## 34. 15:40:20

````text
check if the readme file is upto date
````

## 35. 15:42:59

````text
remove the  Developer text is visible to users.
 "Customer app · port 3000".
 "Ops app · port 3001 · API …".
"localhost:3001".
````

## 36. 15:46:26

````text
@image.png  how is this implemented currently. if not , lets plan a notification center i customer screen for all the inbox msges
````

## 37. 15:49:28

````text
GO ahead with the notification
````

## 38. 16:06:35

````text
@image.png  The task is to build a claims reviewer copilot, plan it properly. wait for the approval for implmentation
````

## 39. 16:10:24

````text
Lets start with the Claim-filing assistant
 In backend, add llm.py a small client for the ACKO gateway (OpenAI-compatible). Base URL https://lpu-hack.ackodev.com/openai, API key from
  environment variable ACKO_API_KEY (never hard-coded), model from env AGENT_MODEL defaulting to vultr/glm-5.3-flash. One function chat(messages,
  tools) that returns the model's reply including any tool calls. 
````

## 40. 16:14:59

````text
write a .envexample for it 
````

## 41. 16:17:31

````text
 In backend/agent_tools.py, add these tools as Python functions with JSON schemas for tool calling. Each one uses the existing backend code, not
  raw SQL:
  - lookup_policy(policy_no, reg_no): same logic as POST /api/policies/lookup
  - list_garages(city optional)
  - required_documents(claim_type): from the B1 table
  - preview_claim(draft): same as /api/claims/preview, saves nothing
  - file_claim(draft): same as POST /api/claims
  Each call returns a result dict and is appended to a tool log list with name, input and output.
````

## 42. 16:19:30

````text
In backend/agent.py, write the agent loop: send messages + tools to the model, run any tool calls, send results back, repeat at most 6 times per turn.
  Hard rules in code (not only in the prompt):
  - file_claim is blocked unless the request has confirmed: true (set only by the customer's Confirm button). If blocked, return
  "needs_confirmation" with the draft.
  - lookup_policy must succeed before any other tool can see that policy's data.
  System prompt rules: today is 2026-12-12; never guess policy, registration, date, garage, amounts or declarations, ask instead; always confirm
  the date back ("so this was on 11 Dec?"); ask one question at a time; after filing, explain the status and missing_documents only from the API  response; never say a claim is approved or rejected unless the API said so.
````

## 43. 16:25:26

````text
 Add post /api/agent/chat with body {messages, draft, confirmed}. It runs the agent and returns {reply, draft, tool_calls, needs_confirmation,
  filed_claim}. Log every tool call to the server log too.
  Check - send the brief's example message. It should ask for the registration and file nothing.
````

## 44. 16:30:48

````text
in the customer app add a "Describe what happened" chat screen at /assistant, linked from home. Show chat bubbles; under each agent reply show the tool calls as small expandable lines (tool name, input, result). When needs_confirmation is true, show a summary card of the draft claim with the live payout and a "Confirm and file" button that resends with confirmed: true. After filing, show a link to the tracking page. Keep the normal form as the fallback.
````

## 45. 16:42:35

````text
Update README: Level 3 option chosen: 3A. Add the agent and its tools to the architecture diagram, and document POST /api/agent/chat.
  Then add decision-log lines yourself for: the model you picked, your own loop over a framework, and blocking filing in code.
````

## 46. 16:44:00

````text
Give the system prompt that is being used for the assistant
````

## 47. 16:49:47

````text
Check the entire code base once for any missing requirements
````

## 48. 17:01:31

````text
give all the prompts i have sumbitted to you in a .md file called OpenCode_sessions.md
````
