-- M53: each email has its own stop link. It shows no bills and keeps working after the buyer's payment link changes.
alter table reminder_messages add column stop_token text unique;

-- When a buyer's address is corrected, an earlier email may have reached a stranger, and its payment link shows the
-- buyer's bills. That link stops working and the next reminder makes a new one. A trigger, so that imports, the
-- buyer page and anything added later are all covered.
create function retire_pay_link() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if lower(new.email) is distinct from lower(old.email) and exists (
    select 1 from reminder_messages m
     where m.buyer_id = old.id and m.recipient is not null and lower(m.recipient) <> lower(coalesce(new.email, ''))
       and (m.maybe_sent or m.delivery not in ('sending', 'failed', 'cancelled'))
  ) then
    new.pay_token := null;
  end if;
  return new;
end $$;
create trigger buyers_retire_pay_link before update of email on buyers for each row execute function retire_pay_link();
