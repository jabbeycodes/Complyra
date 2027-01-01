# Operator AI setup

**Why:** AI extraction was off for every agency and nothing could turn it on.
The operator's AI page had no on switch, changed only the operator's own
agency, and showed little of the configuration.

**Approaches:** revive draft PR 184 (one operator screen with an agency picker,
model, acknowledged enablement and verification), chosen; design fresh;
rebuild the whole operator stack PR 184 sat on (#181 to #183), too large.

**What:**

- *Connection:* provider, project, region, last check (result, time, model,
  error); "Check connection" runs a one-word test against the default model.
  Credentials stay server secrets.
- *Default model:* platform-wide; agencies without their own use it.
- *Agency AI extraction:* agency picker, on/off, optional model. Turning on
  needs the operator to confirm the Google Cloud BAA and the agency's
  authorization; who and when are recorded. Each agency's operator Settings
  shows its AI state and links here.
- *What the AI reads:* PCSP and annual physician order extraction, and the
  limits.

**Fixes along the way:** chart PDFs (and so the intake PCSP picker) allow
15 MB, like the AI upload; the browser sends at most 120,000 characters, the
same as the function reads; the connection check uses the default model.

**Not included:** typing credentials into the app, reading scanned PDFs, other
AI providers.

**Data:** `platform_ai_settings` (one row, no grants: RPC and service role
only), `agency_ai_settings` (model nullable = default; confirmation columns),
`ai_settings_changes` (operator-readable history; its own table because
`document_audit_log`'s scope trigger refuses events from non-members), RPCs
`operator_ai_setup`, `operator_set_platform_ai`, `operator_set_agency_ai`.
