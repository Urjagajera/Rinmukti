-- M59: who made a buyer's code, so that it ends with that person's access.
alter table buyer_access add column created_by bigint;  -- members.id, or 0 for the owner who registered; null for email codes
create index buyer_access_maker on buyer_access (seller_id, created_by) where ended_at is null;
-- Nobody knows who made the earlier ones.
update buyer_access set ended_at = now() where sent_by = 'business' and ended_at is null;
