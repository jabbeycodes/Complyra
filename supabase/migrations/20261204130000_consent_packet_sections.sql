-- Consent packets: sections signed separately on paper.
--
-- New packets freeze PACKET_SECTIONS (consentPacketContent.ts) into their
-- snapshot. A paper filing then carries p_signer->'sections': one signature
-- per section, checked here against the packet's OWN frozen sections, and
-- each consent records its own section's signer, authority and date.
--
-- Unchanged:
--   * packets already prepared have no 'sections' and keep one signature;
--   * the secure link keeps one signature for the decisions and cannot
--     submit sections (so it can never claim the Individual's receipt);
--   * RPC names and arguments, RLS, evidence and immutability.
--
-- The nine-choice rule becomes "every item in this packet's snapshot".
-- complete/validate otherwise reproduce 20261120120000 verbatim.
--
-- UNAPPLIED - production application is a separate step. Deploy the app and
-- the consent-signing function FIRST: an older app cannot file a sectioned
-- paper packet, and is refused with a clear message.
begin;

create or replace function private.packet_content() returns jsonb language sql immutable set search_path=public,pg_temp as $body$ select $copy${"items":[{"key":"participation","typeId":"service","label":"Participation in agency services","text":"I choose whether the Individual may take part in the services arranged with this agency."},{"key":"photograph","typeId":"photograph","label":"Photographs for identification and recreation","text":"I choose whether identification and recreational photographs may be kept in the case record, including sharing an identification photograph with law enforcement during an emergency."},{"key":"medications","typeId":"medication","label":"Prescribed medication support","text":"I choose whether the agency may support medication administration under physician or psychiatrist orders for medical or mental health needs. Before a non-emergency medication begins, the prescriber explains its purpose and possible side effects."},{"key":"emergency","typeId":"emergency","label":"Urgent medical assistance","text":"I choose whether emergency medical care, including surgery when needed, may be arranged when the guardian cannot be reached."},{"key":"outings","typeId":"outings","label":"Supported community activities","text":"I choose whether the Individual may join activities away from home with education, support, and oversight appropriate to the activity."},{"key":"law_enforcement","typeId":"law_enforcement","label":"Safety coordination with law enforcement","text":"I choose whether the agency may contact police and provide relevant information when the Individual is missing or there is a safety concern."},{"key":"information","typeId":"information","label":"Health information exchange","text":"I choose whether the agency may exchange the listed health information with healthcare providers to keep the required medical file current and support coordinated care. This permission lasts while the agency provides residential services, subject to the review date shown. I may end it by written notice; that notice cannot reverse information already shared. I receive a copy. My choice is voluntary and does not determine treatment, payment, or eligibility."},{"key":"rights","typeId":"rights","label":"Rights information and grievance process","text":"I received the state Individual Rights publication and this agency's grievance procedure. I was offered time to read them, discuss concerns, and ask questions."},{"key":"media","typeId":"media","label":"Public media and social media","text":"Choose how names, event information, photographs, sound recordings, and video may be used for recreation or promotion in public settings: full permission, group photographs only, or no permission."}],"healthScope":["Visit notes: specialists, urgent care, emergency department, and annual physicals","Mental health assessments and recommendations","Immunization records","Laboratory and other test results","Prescriber orders","Behavior reports"],"copyVersion":"complyrer-consents-2026-12-v2","sections":[{"key":"booklet","title":"Rights booklet receipt","kind":"receipt","signedBy":"The Individual","text":"My rights were reviewed with me in a way I understand. I received the state Individual Rights publication and had time to ask questions.","itemKeys":[]},{"key":"rights","title":"Rights information and grievance process","kind":"decisions","signedBy":"Individual or legal decision maker, with a witness","text":"","itemKeys":["rights"]},{"key":"information","title":"Health information exchange","kind":"decisions","signedBy":"Individual or legal decision maker, with a witness","text":"","itemKeys":["information"]},{"key":"services","title":"Services and treatment decisions","kind":"decisions","signedBy":"Individual or legal decision maker, with a witness","text":"","itemKeys":["participation","photograph","medications","emergency","outings","law_enforcement"]},{"key":"media","title":"Public media and social media","kind":"decisions","signedBy":"Individual or legal decision maker, with a witness","text":"","itemKeys":["media"]}]}$copy$::jsonb; $body$;

-- The signature governing one item: its section's, or the packet's single one.
create function private.packet_item_signature(p_snapshot jsonb,p_signer jsonb,p_key text) returns jsonb
language sql immutable set search_path=public,pg_temp as $$
 select coalesce((select p_signer->'sections'->(x->>'key') from jsonb_array_elements(coalesce(p_snapshot->'sections','[]'::jsonb)) x
  where x->'itemKeys' ? p_key limit 1),p_signer);
$$;

create function private.validate_packet_sections(p_signer jsonb,p public.consent_packets) returns void
language plpgsql set search_path=public,pg_temp as $$
declare x jsonb;s jsonb;f text;need text[];signed date;
begin
 if jsonb_typeof(p_signer->'sections') is distinct from 'object' then raise exception 'Record who signed each section.'; end if;
 if exists(select 1 from jsonb_object_keys(p_signer->'sections') k where not exists(select 1 from jsonb_array_elements(p.snapshot->'sections') e where e->>'key'=k)) then raise exception 'Unexpected packet section.'; end if;
 for x in select * from jsonb_array_elements(p.snapshot->'sections') loop
  s:=p_signer->'sections'->(x->>'key');
  if jsonb_typeof(s) is distinct from 'object' or (s?'outcome')<>(x->>'kind'='receipt') then raise exception '%: record this section''s signature.',x->>'title'; end if;
  if x->>'kind'='receipt' then
   if coalesce(s->>'outcome','') not in ('signed','unable') then raise exception '%: record whether the Individual signed.',x->>'title'; end if;
   need:=case when s->>'outcome'='signed' then array['printedName','signature','reviewedBy'] else array['printedName','reason','witness','reviewedBy'] end;
  else
   need:=array['printedName','signature','witness'];
   if coalesce(s->>'authority','') not in ('Self','Parent','Guardian','Medical Power of Attorney','Other') or (s->>'authority'='Other' and length(trim(coalesce(s->>'authorityOther','')))=0) then raise exception '%: state the signer''s legal authority.',x->>'title'; end if;
  end if;
  foreach f in array need loop
   if length(trim(coalesce(s->>f,'')))=0 then raise exception '%: complete %.',x->>'title',f; end if;
  end loop;
  if exists(select 1 from jsonb_each_text(s) e where length(e.value)>500) then raise exception '%: keep signature fields within 500 characters.',x->>'title'; end if;
  if s->'checked' is distinct from 'true'::jsonb then raise exception '%: check this section against the signed copy.',x->>'title'; end if;
  if coalesce(s->>'signedOn','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '%: use a valid signing date.',x->>'title'; end if;
  signed:=(s->>'signedOn')::date;
  if signed>(now() at time zone 'America/Chicago')::date or signed>(p.snapshot->>'reviewOn')::date then raise exception '%: use a valid signing date.',x->>'title'; end if;
 end loop;
 -- The packet-level signer names who the audit trail shows: it must be one
 -- of the recorded decision signers, never someone else.
 if not exists(select 1 from jsonb_array_elements(p.snapshot->'sections') e
  where e->>'kind'='decisions' and p_signer->'sections'->(e->>'key')->>'printedName'=p_signer->>'printedName'
  and p_signer->'sections'->(e->>'key')->>'authority'=p_signer->>'authority') then raise exception 'The packet signer must be a section signer.'; end if;
end;
$$;

create or replace function private.validate_packet_submission(p_choices jsonb,p_signer jsonb,p public.consent_packets,p_external boolean) returns void
language plpgsql set search_path=public,pg_temp as $$
declare item jsonb;f text;
begin
 if jsonb_typeof(p_choices) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_choices))<>jsonb_array_length(p.snapshot->'items') then raise exception 'Complete every packet choice.'; end if;
 for item in select * from jsonb_array_elements(p.snapshot->'items') loop
  if coalesce(p_choices->>(item->>'key'),'')<>all(case when item->>'key'='media' then array['full','group','none'] else array['yes','no'] end) then raise exception 'Invalid packet choice.'; end if;
 end loop;
 if p.snapshot?'sections' and not p_external then
  perform private.validate_packet_sections(p_signer,p);return;
 end if;
 if p_signer?'sections' then raise exception 'This packet takes one signature here.'; end if;
 foreach f in array array['printedName','signature','witness'] loop
  if length(trim(coalesce(p_signer->>f,''))) not between 1 and 500 then raise exception 'Complete signer, signature, and witness.'; end if;
 end loop;
 if p_signer->'accepted' is distinct from 'true'::jsonb or coalesce(p_signer->>'authority','') not in ('Self','Parent','Guardian','Medical Power of Attorney','Other') or (p_signer->>'authority'='Other' and length(trim(coalesce(p_signer->>'authorityOther','')))=0) then raise exception 'State legal authority and signing agreement.'; end if;
 if p_signer->>'signedOn' is null or (p_signer->>'signedOn') !~ '^\d{4}-\d{2}-\d{2}$' or (p_signer->>'signedOn')::date>(now() at time zone 'America/Chicago')::date or (p_signer->>'signedOn')::date>(p.snapshot->>'reviewOn')::date then raise exception 'Use a valid signing date.'; end if;
end;
$$;

create or replace function private.complete_consent_packet(p_id uuid,p_choices jsonb,p_signer jsonb,p_evidence jsonb,p_external boolean) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.consent_packets;item jsonb;prior uuid;content bytea;s jsonb;
begin
 select * into p from public.consent_packets where id=p_id for update;
 if p.id is null or p.signed_at is not null or p.status='draft' then raise exception 'Packet unavailable or already signed.' using errcode='42501'; end if;
 if not p_external and not private.can_manage_consent(p.agency_id,p.individual_id) then raise exception 'Packet access denied.' using errcode='42501'; end if;
 perform private.validate_packet_submission(p_choices,p_signer,p,p_external);
 content:=decode(p_evidence->>'base64','base64');
 if content is null or octet_length(content) not between 1 and 4194304 or length(coalesce(p_evidence->>'name',''))=0 then raise exception 'Attach signed evidence up to 4 MB.'; end if;
 if not ((p_evidence->>'mime'='application/pdf' and substring(content from 1 for 5)=convert_to('%PDF-','UTF8')) or (not p_external and p_evidence->>'mime'='image/png' and substring(content from 1 for 4)=decode('89504e47','hex')) or (not p_external and p_evidence->>'mime'='image/jpeg' and substring(content from 1 for 2)=decode('ffd8','hex'))) then raise exception 'Unsupported signed evidence.'; end if;
 -- Serialize renewal creation for this Individual, including simultaneous packets.
 perform 1 from public.individuals where id=p.individual_id for update;
 update public.consent_packets set status='filed',signed_at=now(),filed_at=now(),choices=p_choices,signer=p_signer,evidence_name=p_evidence->>'name' where id=p.id returning * into p;
 for item in select * from jsonb_array_elements(p.snapshot->'items') loop
  prior:=null;
  s:=private.packet_item_signature(p.snapshot,p_signer,item->>'key');
  select c.id into prior from public.individual_consents c where c.agency_id=p.agency_id and c.individual_id=p.individual_id and c.type_id=item->>'typeId' and c.activated_at is not null
  and not exists(select 1 from public.individual_consents n where n.supersedes_id=c.id and n.activated_at is not null) order by c.created_at desc limit 1 for update;
  insert into public.individual_consents(agency_id,individual_id,type_id,details,supersedes_id,created_by,activated_at,activated_by,packet_id)
  values(p.agency_id,p.individual_id,item->>'typeId',jsonb_build_object('covers',item->>'text','outcome',p_choices->>(item->>'key'),
   'giver',case when s->>'authority'='Self' then 'individual' when s->>'authority'='Guardian' then 'guardian' else 'representative' end,
   'giverName',s->>'printedName','relationship',(s->>'authority')||case when coalesce(s->>'authorityOther','')<>'' then ': '||(s->>'authorityOther') else '' end,
   'signedOn',s->>'signedOn','effectiveOn',p.snapshot->>'effectiveOn','reviewOn',p.snapshot->>'reviewOn','packetId',p.id),prior,p.created_by,p.signed_at,auth.uid(),p.id);
 end loop;
 insert into public.consent_packet_evidence values(p.id,p.agency_id,p.individual_id,p_evidence);
 delete from private.consent_packet_tokens where packet_id=p.id;
 perform private.packet_audit(p,'signed');perform private.packet_audit(p,'filed');
 if exists(select 1 from public.memberships m where m.agency_id=p.agency_id and m.user_id=p.created_by and m.role_key in ('house_manager','program_manager','nurse') and (m.expires_on is null or m.expires_on>=(now() at time zone 'America/Chicago')::date)) then
 insert into public.notifications(agency_id,user_id,type,title,body,deep_link,entity_type,entity_id,dedupe_key)
 values(p.agency_id,p.created_by,'consent.packet_signed','Consent packet filed',(p.snapshot->>'individualName')||': signed consent packet filed.','/consents','consent_packet',p.id::text,'consent.packet_signed:'||p.id::text||':'||p.created_by::text) on conflict do nothing;
 end if;
end;
$$;

drop function private.validate_packet_submission(jsonb,jsonb,public.consent_packets);
revoke all on function private.packet_content(),private.packet_item_signature(jsonb,jsonb,text),private.validate_packet_sections(jsonb,public.consent_packets),
 private.validate_packet_submission(jsonb,jsonb,public.consent_packets,boolean),private.complete_consent_packet(uuid,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated;

commit;
