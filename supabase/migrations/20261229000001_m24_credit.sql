-- Null follows the suggested limit. Zero is an explicit advance-only choice.
alter table buyers add column credit_limit_paise bigint
  check (credit_limit_paise between 0 and 99999999999999);
