-- Correct pre-enrollment defaults without rescheduling any filed evidence.
with enrolled as (
  select individual_id, agency_id,
    case
      when pg_input_is_valid(profile->>'enrolledOn', 'date')
        then (profile->>'enrolledOn')::date
    end as enrolled_on
  from public.individual_profiles
)
update public.clinical_renewals as r
set next_due_on = (e.enrolled_on + case r.kind
  when 'annual_physical' then interval '1 month'
  when 'vision' then interval '6 months'
  when 'dental' then interval '4 months'
  when 'flu_shot' then interval '2 months'
  else interval '0 months'
end)::date,
    last_uploaded_on = null
from enrolled as e
where e.individual_id = r.individual_id
  and e.agency_id = r.agency_id
  and r.next_due_on < e.enrolled_on
  and r.file_id is null
  and r.last_document_title is null
  and r.last_evidence_kind is null;
