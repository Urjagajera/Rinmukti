-- Invalidate evidence on every write path, even when a value changes back.
alter table buyers add column identity_version integer not null default 1;
create function bump_buyer_identity() returns trigger language plpgsql as $$
begin
  if row(new.name,new.gstin,new.legal_name,new.business_type,new.registered_address,new.udyam_reference)
     is distinct from row(old.name,old.gstin,old.legal_name,old.business_type,old.registered_address,old.udyam_reference) then
    new.identity_version := old.identity_version + 1;
  end if;
  return new;
end $$;
create trigger buyer_identity_change before update on buyers
  for each row execute function bump_buyer_identity();

create table buyer_identity_checks (
  id bigint generated always as identity primary key,
  buyer_id bigint not null references buyers(id),
  version integer not null,
  source text not null,
  outcome text not null,
  actor text not null,
  checked_at timestamptz not null,
  other_id bigint references buyers(id),
  other_version integer,
  check (
    (source = 'duplicate' and outcome = 'dismissed' and other_id is not null and other_id <> buyer_id and other_version is not null)
    or (other_id is null and other_version is null and (
      (source = 'comparison' and outcome in ('match','mismatch'))
      or (source in ('gst','pan') and outcome in ('checked','mismatch','unavailable'))
      or (source = 'provider' and outcome in ('verified','mismatch','unavailable'))
    ))
  )
);
alter table buyer_identity_checks enable row level security;
create index buyer_checks_recent on buyer_identity_checks (buyer_id,id desc);
create index buyer_checks_other on buyer_identity_checks (other_id) where other_id is not null;
create index buyer_identity_match on buyers (seller_id,gstin) where gstin is not null;
