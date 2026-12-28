-- M83: the business can offer a plan too, and a plan can have up to 12 payments.
alter table installment_plans drop constraint installment_plans_schedule_check;
alter table installment_plans add constraint installment_plans_schedule_check check (jsonb_array_length(schedule) between 2 and 12);
alter table installment_plans add column proposed_by text not null default 'buyer' check (proposed_by in ('buyer', 'owner'));
-- Who said yes or no. Empty while a plan waits, and for one that ended before an answer.
alter table installment_plans add column answered_by text check (answered_by in ('buyer', 'owner'));
update installment_plans set answered_by = 'owner' where reviewed_at is not null;
