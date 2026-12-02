# Individual intake + annual physician orders — audit and plan (2026-12-01)

Scope: PCSP/ISP upload at onboarding, AI extraction and review, annual
physician orders (tracking, generating, printing, signed copy), and how all
of it reaches the profile, compliance tracker, notifications and Audit Me.

Reference document: a signed annual supply/equipment order letter (agency
letterhead → "Dear Dr. …", a bulleted list of supplies, DME and a diet
texture order, signature + date lines, DPM signer block). Its items fall
into four groups that the product has to tell apart:

| Group | Examples from the letter | Where it should live |
|---|---|---|
| Consumable supplies | vinyl gloves, washable chux + disposable underpads, wipes, adult briefs, clothing protectors, protein drinks | physician order line items (annual renewal) |
| Durable equipment (DME) | wheelchair, shower chair, changing table, overhead lift, Hoyer lift + slings | order line items **and** `adaptive_equipment` (monthly equipment checks) |
| Diet / texture | meals crushed, mixed with applesauce or pudding | order line item **and** the profile diet field / delegation |
| Clinical orders (not in this letter, but typical) | vitals, treatments, therapies, labs | order line items, tracked with a frequency |

---

## 1. What already exists (do not rebuild)

| Capability | Where |
|---|---|
| AI document pipeline: upload → client-side text extraction → `extract-pcsp` edge function (Vertex) → review → approve → activate, per-agency BAA gate | `src/features/documents/*`, `supabase/functions/extract-pcsp`, `20260914120000_pcsp_extraction.sql` |
| Two document types: `pcsp` and `annual_physician_order` | `src/data/documents.ts:23` |
| Review page: side-by-side, edit/remove items, **manually add** missing items, approve, activate one by one | `ExtractionReviewPage.tsx`, RPCs `update_/add_/remove_trackable_item`, `approve_extraction`, `activate_trackable_item` |
| Item kinds: `protocol_needs_delegation`, `physician_order`, `training_requirement`, `deadline`, `missing_signature`, `review_task` | same migration |
| Document audit log + bell notifications on extract / approve / activate | `document_audit_log`, `private.notify_permission_holders` |
| Annual physician-order **renewal cycle**: `clinical_renewals.kind = 'physician_orders'`, 12-month interval, next due date, evidence upload (`evidence_kind = 'physician_orders'`), every file linked by `renewal_id` | `20260913120000_lifepath_chart_schema.sql:128`, `20261105150000_chart_files_renewal_link.sql`, renewal card in `AssignedDocsPanel.tsx` |
| Renewals reach Audit Me through plan stacks (`planRenewals` in the timeline) | `CommandCenter.tsx:353` |
| `adaptive_equipment` with `source in ('pcsp','manual')` + monthly equipment logs | chart schema, `MonthlyEquipmentCard.tsx` |
| Agency rule `expirations.order_reminder_days` | `src/data/rules.ts:80` |
| Branded PDF toolkit (letterhead, layout) used by ~20 printouts | `src/pdf/brandHeader.ts`, `src/pdf/layout.ts` |
| Onboarding form with "Upload a PCSP" vs "Add manually" | `AddIndividualForm.tsx` |

**Verdict on the question "are annual physician orders integrated?"** —
partly. The *annual date* is tracked (one renewal row per individual), and an
order document can be uploaded and AI-extracted. But the *orders
themselves* are never tracked: activating a `physician_order` item only flips
its status. Nothing records what is ordered, nothing generates the letter,
and the renewal never sends a reminder.

---

## 2. Gaps

### Intake / extraction
1. **Onboarding upload skips AI.** `createIndividual({ file })` calls
   `uploadDocument` (chart `documents` table). The AI pipeline lives on a
   separate "Document upload" page (`register_document_upload`). A PM who
   uploads the PCSP during intake gets no extraction and has to upload it a
   second time.
2. **Activation is a dead end for every item kind except protocols.**
   `activate_trackable_item` only hands `protocol_needs_delegation` to the
   delegation system. `physician_order`, `deadline`, `training_requirement`
   become `activated` and feed nothing — not the chart, not due items, not
   the compliance score, not Audit Me.
3. **Goals and tracking frequencies are extracted but never proposed.**
   `outcomes[]` (title, description, support strategies) is shown read-only;
   no item is proposed, so nothing seeds `isp_programs`. The schema has no
   `tracking_frequency` / measurement field for outcomes.
4. **Dietary and behavioral supports are not proposed as items**, so a
   texture order like "meals crushed" never reaches the profile or staff.
5. **PCSP `physician_orders` schema is thin** (`description`, `date`) — no
   category, frequency or quantity, so supplies vs DME vs diet cannot be
   routed.
6. **No intake status on the individual.** Nothing says "PCSP uploaded, 12
   requirements awaiting review" on the profile or roster.

### Annual physician orders
7. **No order line-item store.** `clinical_renewals` holds one date per
   individual; the list of what was ordered lives only in an uploaded PDF.
8. **No generator.** There is no `physicianOrderPdf` and no editor; the
   letter in the reference was written by hand in Word.
9. **No physician on the profile** (name, practice, fax), so a letter cannot
   be addressed automatically.
10. **No "awaiting signature" state.** Renewal is either current or due;
    a letter printed and sent to the doctor but not yet returned is
    invisible.
11. **DME orders don't reach monthly equipment checks** (`adaptive_equipment`
    is filled manually).
12. **No proactive reminders.** `expirations.order_reminder_days` is not used
    for clinical renewals and `sweep-operating-reminders` does not read
    `clinical_renewals`; the due date only shows passively in Audit Me.
13. **QA checklist has no physician-order line** (`qaAudit.ts` covers the
    annual physical only).

---

## 3. Recommended approach

Principle: **one renewal cycle, one pipeline, one new table.** Keep
`clinical_renewals('physician_orders')` as the annual cycle, keep
`document_*` as the intake pipeline, and add a single line-item table that
both the extractor and the letter editor read and write. Every timing rule
is an agency setting.

### Data model (one migration)
```
individual_physician_orders            -- the standing order list
  id, agency_id, individual_id,
  category  text  check in ('supply','equipment','diet','clinical','other'),
  description text, frequency text null, quantity text null,
  source text check in ('pcsp','annual_order','manual'),
  source_item_id uuid null  -> document_trackable_items,
  adaptive_equipment_id uuid null,      -- set for category='equipment'
  status text check in ('active','discontinued'),
  last_signed_on date null, created_by, timestamps

physician_order_requests               -- one per letter sent
  id, agency_id, individual_id, renewal_id -> clinical_renewals,
  status text check in ('draft','awaiting_signature','signed','void'),
  physician jsonb, items jsonb (snapshot printed), body jsonb (editable copy),
  printed_at, sent_at, signed_on, signed_file_id -> chart_files,
  created_by, timestamps

individual_profiles.profile.physician  -- name, practice, phone, fax (jsonb, no migration)
```
Plus agency rules (existing `rule_settings` pattern):
`physician_orders.reminder_days` (reuse `expirations.order_reminder_days`),
`physician_orders.signature_followup_days` (default 14),
`physician_orders.letter_template` (intro/closing text).

### Phase 1 — make activation real (backend; biggest payoff)
- Extend `extract-pcsp` schemas: physician orders get `category`,
  `frequency`, `quantity`; outcomes get `tracking_frequency` and
  `measurement`; propose `isp_goal` and `diet_order` items.
- Extend `activate_trackable_item`:
  - `physician_order` → upsert `individual_physician_orders`; if
    `equipment`, also upsert `adaptive_equipment (source 'pcsp')`.
  - `diet_order` → order line (category `diet`) + profile diet field.
  - `isp_goal` → **draft** `isp_programs` row (PM still finalizes in
    `IspConfigSection`; drafts already exist there).
  - `deadline` / `training_requirement` → existing deadline + training
    checklist surfaces.
- Approving an `annual_physician_order` extraction sets the physician-orders
  renewal (`last_uploaded_on`, `next_due_on` = expiry or +12 mo, file link)
  and marks the listed lines `last_signed_on`.
- Every handoff writes `document_audit_log` with the target row id.

### Phase 2 — onboarding in one pass
- `AddIndividualForm` "Upload a PCSP" also calls `register_document_upload`
  + extraction when the agency's AI gate is on, then routes the PM straight
  to Extraction review filtered to that individual. AI off → today's
  behaviour plus an "Add requirements manually" link to the same review
  screen (manual `add_trackable_item` already exists).
- "Intake" strip on the chart: PCSP uploaded · N items to review · N
  activated · physician on file · orders on file.

### Phase 3 — physician order letter
- **Where:** the existing physician-orders renewal card on the chart gains
  "Prepare renewal letter" (no new nav page).
- **Editor:** pre-filled from active order lines (PCSP + manual + last
  year), grouped Supplies / Equipment / Diet / Clinical; check/uncheck,
  edit wording, add items not in the PCSP, edit intro/closing, physician
  address. Save as draft.
- **Print:** `src/pdf/physicianOrderPdf.ts` on `brandHeader` + `layout`:
  agency letterhead, date, physician address block, individual name/DOB/DMH
  id, grouped bullet list (bold category headers), optional per-item
  "approved / not approved" tick column for the physician, signature, printed
  name, date and NPI lines, signer block (name, title, office, fax).
  Printing moves the request to `awaiting_signature`.
- **Signed copy:** "Upload signed copy" reuses the renewal evidence upload
  (`chart_files.renewal_id`, `evidence_kind 'physician_orders'`), sets the
  request `signed`, advances the renewal 12 months, stamps
  `last_signed_on` on the printed lines. Optional: run the
  `annual_physician_order` extraction on the scan to confirm a signature is
  present and flag struck-through items for review.

### Phase 4 — notifications and Audit Me
- `sweep-operating-reminders`: renewal due in `reminder_days`, overdue, and
  `awaiting_signature` older than `signature_followup_days` → bell to
  PM/DPM via `notify_permission_holders` with dedupe keys.
- Audit Me: add "physician orders awaiting signature" and "active
  equipment with no signed order" findings next to `planRenewals`;
  add a `record.physician-orders` line to `qaAudit.ts`.
- Compliance score / due items read the renewal (already) plus overdue
  awaiting-signature requests.

### Tests to add
SQL migration test for both tables + RLS; activation handoff tests per item
kind; `physicianOrderPdf` render test (like `carePlanPdf.test.ts`); review
page "add missing item" → activate → appears on chart; Playwright: intake
upload → review → activate → print letter → upload signed → renewal current.

---

## 4. Suggested order
Phase 1 → Phase 3 → Phase 4 → Phase 2. Phase 1 makes existing extractions
useful immediately; Phase 3 is the most visible win for PMs; Phase 2 is the
smallest change once the review screen does real work.

---

## 5. Status (2026-12-01)

| Phase | State | Where |
|---|---|---|
| 1. Activation feeds the chart | Built | `20261201160000_physician_order_lines.sql`, `PhysicianOrdersList.tsx` |
| 3. Physician order letter | Built | `20261201170000_physician_order_requests.sql`, `physicianOrderPdf.ts`, `PhysicianOrderLetterPanel.tsx` |
| 4. Reminders + Audit Me | Built | `20261201180000_physician_order_reminders.sql` (daily `private.sweep_all_physician_orders()`), Audit Me "Physician order letter" timeline rows |
| 2. Onboarding runs AI extraction | Built | `AddIndividualForm.tsx` + shared `documents/aiUpload.ts` (same pipeline as Document upload), intake line on the chart Overview (`documents/IntakeStatus.tsx`) |

Settings each agency controls: `expirations.order_reminder_days` (due-soon
bands, default 30/14/7) and `expirations.order_signature_followup_days`
(unsigned-letter follow-up, default 14).

Deliberately not done: an auto-verify mapping for the QA line
`record.med-orders` (it also covers medication orders, and auto-verify
mappings are a founder-approved list) and an "equipment with no signed
order" finding.
