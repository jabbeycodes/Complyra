-- Consent packets: the Rights booklet receipt is a durable packet state.
--
-- PR #335 shipped sections knowing the secure link cannot record the
-- Individual's booklet receipt, yet a link submission still files the
-- packet and reads as complete. Signed packet rows are immutable, so the
-- receipt a manager records afterwards lives in its own table, and one
-- status function states the receipt position for every packet:
--
--   'not_required'  the packet predates sections; no receipt is owed.
--   'recorded'      the receipt is on file: inside the paper filing's
--                   section signatures, or recorded later in this table.
--   'pending'       a sectioned packet was filed without the receipt.
--                   Corrective action is required; the packet must not
--                   read as complete in the register, compliance views
--                   or exports while it is pending.
--
-- Recording is manager-gated (can_manage_consent), validated with the
-- same rules the paper route applies to the receipt section, and lands
-- in the packet audit trail. Receipt rows are immutable once recorded.
--
-- The link filing's evidence cannot prove a receipt collected later, so the
-- signed receipt page is required and kept beside it, just as immutable.
-- The row also freezes who recorded it and when, so the register and the
-- exported packet can say the receipt was added after filing.
--
-- UNAPPLIED - production application is a separate step. The change is
-- additive: older app builds keep working, they simply do not show the
-- receipt state or the correction action yet.
begin;

create table public.consent_packet_receipts (
 packet_id uuid primary key references public.consent_packets(id),
 agency_id uuid not null references public.agencies(id),
 individual_id uuid not null references public.individuals(id),
 receipt jsonb not null,
 recorded_by uuid not null references public.profiles(id),
 recorded_by_name text not null,
 recorded_at timestamptz not null default now(),
 evidence_name text not null
);
-- The page's bytes live apart, as consent_packet_evidence does, so listing
-- packets never carries them.
create table public.consent_packet_receipt_evidence (
 packet_id uuid primary key references public.consent_packet_receipts(packet_id),
 agency_id uuid not null,
 individual_id uuid not null,
 evidence jsonb not null
);
alter table public.consent_packet_receipts enable row level security;
alter table public.consent_packet_receipts force row level security;
create policy consent_packet_receipts_read on public.consent_packet_receipts for select to authenticated using (
 private.can_read_individual(agency_id,individual_id) and private.role_key_in(agency_id,'{house_manager,program_manager,nurse,auditor,administrator}'));
revoke all on public.consent_packet_receipts from public,anon,authenticated;
grant select on public.consent_packet_receipts to authenticated;
create trigger consent_packet_receipts_immutable before update or delete on public.consent_packet_receipts for each row execute function private.packet_immutable();
alter table public.consent_packet_receipt_evidence enable row level security;
alter table public.consent_packet_receipt_evidence force row level security;
create policy consent_packet_receipt_evidence_read on public.consent_packet_receipt_evidence for select to authenticated using (
 private.can_read_individual(agency_id,individual_id) and private.role_key_in(agency_id,'{house_manager,program_manager,nurse,auditor,administrator}'));
revoke all on public.consent_packet_receipt_evidence from public,anon,authenticated;
grant select on public.consent_packet_receipt_evidence to authenticated;
create trigger consent_packet_receipt_evidence_immutable before update or delete on public.consent_packet_receipt_evidence for each row execute function private.packet_immutable();

-- Main's two catalog sweeps (family viewer guard 20261206220000, discharged
-- person guard 20261219230000) cover every table that exists when they run.
-- A fresh database runs this file first and they pick these tables up; hosted
-- ran them before this file, so the tables take the same guards here.
do $$
begin
 if to_regprocedure('private.apply_viewer_guard(regclass)') is not null then
  perform private.apply_viewer_guard('public.consent_packet_receipts');
  perform private.apply_viewer_guard('public.consent_packet_receipt_evidence');
 end if;
 if to_regprocedure('private.guard_discharged_care_write()') is not null then
  create trigger zz_discharged_read_only before insert or update or delete on public.consent_packet_receipts
   for each row execute function private.guard_discharged_care_write();
  create trigger zz_discharged_read_only before insert or update or delete on public.consent_packet_receipt_evidence
   for each row execute function private.guard_discharged_care_write();
 end if;
end;
$$;

-- The frozen key of the receipt section ('booklet' in the current copy).
create function private.packet_receipt_section_key(p_snapshot jsonb) returns text
language sql immutable set search_path=public,pg_temp as $$
 select x->>'key' from jsonb_array_elements(coalesce(p_snapshot->'sections','[]'::jsonb)) x
 where x->>'kind'='receipt' limit 1;
$$;

-- One answer for "where does this packet's booklet receipt stand?",
-- used by the register, compliance views and exports (through the app)
-- and by audit queries directly.
create function private.packet_rights_receipt_status(p public.consent_packets) returns text
language plpgsql stable set search_path=public,pg_temp as $$
declare key text;
begin
 key:=private.packet_receipt_section_key(p.snapshot);
 if key is null then return 'not_required'; end if;
 if coalesce(p.signer->'sections'->key->>'outcome','') in ('signed','unable') then return 'recorded'; end if;
 if exists(select 1 from public.consent_packet_receipts r where r.packet_id=p.id) then return 'recorded'; end if;
 return 'pending';
end;
$$;

-- The receipt-section rules from validate_packet_sections, standing alone
-- so a receipt recorded after filing is held to exactly the same standard.
create function private.validate_packet_receipt(p_receipt jsonb,p public.consent_packets) returns void
language plpgsql set search_path=public,pg_temp as $$
declare title text;need text[];f text;signed date;
begin
 title:=(select x->>'title' from jsonb_array_elements(p.snapshot->'sections') x where x->>'kind'='receipt' limit 1);
 if jsonb_typeof(p_receipt) is distinct from 'object' or not (p_receipt?'outcome') then raise exception '%: record whether the Individual signed.',title; end if;
 if coalesce(p_receipt->>'outcome','') not in ('signed','unable') then raise exception '%: record whether the Individual signed.',title; end if;
 need:=case when p_receipt->>'outcome'='signed' then array['printedName','signature','reviewedBy'] else array['printedName','reason','witness','reviewedBy'] end;
 foreach f in array need loop
  if length(trim(coalesce(p_receipt->>f,'')))=0 then raise exception '%: complete %.',title,f; end if;
 end loop;
 if exists(select 1 from jsonb_each_text(p_receipt) e where length(e.value)>500) then raise exception '%: keep signature fields within 500 characters.',title; end if;
 if p_receipt->'checked' is distinct from 'true'::jsonb then raise exception '%: check this section against the signed copy.',title; end if;
 if coalesce(p_receipt->>'signedOn','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '%: use a valid signing date.',title; end if;
 signed:=(p_receipt->>'signedOn')::date;
 if signed>(now() at time zone 'America/Chicago')::date or signed>(p.snapshot->>'reviewOn')::date then raise exception '%: use a valid signing date.',title; end if;
end;
$$;

create function private.record_packet_rights_receipt(p_id uuid,p_receipt jsonb,p_evidence jsonb) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.consent_packets;state text;content bytea;
begin
 select * into p from public.consent_packets where id=p_id for update;
 if p.id is null or p.signed_at is null then raise exception 'Packet unavailable or not yet signed.' using errcode='42501'; end if;
 if not private.can_manage_consent(p.agency_id,p.individual_id) then raise exception 'Packet access denied.' using errcode='42501'; end if;
 state:=private.packet_rights_receipt_status(p);
 if state='not_required' then raise exception 'This packet has no booklet receipt to record.'; end if;
 if state='recorded' then raise exception 'The booklet receipt is already recorded.'; end if;
 perform private.validate_packet_receipt(p_receipt,p);
 -- The paper filing's file rules (private.complete_consent_packet).
 content:=decode(p_evidence->>'base64','base64');
 if content is null or octet_length(content) not between 1 and 4194304 or length(trim(coalesce(p_evidence->>'name','')))=0 then raise exception 'Attach the signed receipt page, up to 4 MB.'; end if;
 if not coalesce((p_evidence->>'mime'='application/pdf' and substring(content from 1 for 5)=convert_to('%PDF-','UTF8'))
  or (p_evidence->>'mime'='image/png' and substring(content from 1 for 4)=decode('89504e47','hex'))
  or (p_evidence->>'mime'='image/jpeg' and substring(content from 1 for 2)=decode('ffd8','hex')),false) then raise exception 'Unsupported signed evidence.'; end if;
 insert into public.consent_packet_receipts(packet_id,agency_id,individual_id,receipt,recorded_by,recorded_by_name,evidence_name)
 values(p.id,p.agency_id,p.individual_id,p_receipt,auth.uid(),
  coalesce((select nullif(trim(full_name),'') from public.profiles where id=auth.uid()),'Staff member'),p_evidence->>'name');
 insert into public.consent_packet_receipt_evidence(packet_id,agency_id,individual_id,evidence) values(p.id,p.agency_id,p.individual_id,p_evidence);
 perform private.packet_audit(p,'rights_receipt_recorded');
end;
$$;

create function public.record_consent_packet_rights_receipt(p_id uuid,p_receipt jsonb,p_evidence jsonb) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin perform private.record_packet_rights_receipt(p_id,p_receipt,p_evidence); end;
$$;

-- The signed page, for the same readers as the packet's own evidence.
create function public.get_consent_packet_receipt_evidence(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare p public.consent_packets;result jsonb;
begin
 select * into p from public.consent_packets where id=p_id;
 if p.id is null or not private.can_read_individual(p.agency_id,p.individual_id) or not private.role_key_in(p.agency_id,'{house_manager,program_manager,nurse,auditor,administrator}') then raise exception 'Packet access denied.' using errcode='42501'; end if;
 select evidence into result from public.consent_packet_receipt_evidence where packet_id=p_id;
 if result is null then raise exception 'No signed receipt page is on file.'; end if;
 return result;
end;
$$;

revoke all on function private.packet_receipt_section_key(jsonb),private.packet_rights_receipt_status(public.consent_packets),
 private.validate_packet_receipt(jsonb,public.consent_packets),private.record_packet_rights_receipt(uuid,jsonb,jsonb),
 public.record_consent_packet_rights_receipt(uuid,jsonb,jsonb),public.get_consent_packet_receipt_evidence(uuid) from public,anon,authenticated;
grant execute on function public.record_consent_packet_rights_receipt(uuid,jsonb,jsonb),public.get_consent_packet_receipt_evidence(uuid) to authenticated;

commit;
