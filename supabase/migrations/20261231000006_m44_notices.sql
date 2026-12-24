-- M44: which notifications the owner has read. The notifications themselves are worked out from live records,
-- so a paid bill disappears by itself and nothing here can send or change anything.
create table notice_reads (
  seller_id bigint not null references sellers(id),
  item_key  text not null,
  read_at   timestamptz not null,
  primary key (seller_id, item_key)
);
alter table notice_reads enable row level security;
