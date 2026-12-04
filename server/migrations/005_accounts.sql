-- A repair can cover several accounts of one customer.
alter table jobs add column accounts text[];
update jobs set accounts = array[account_id],
  mapping = mapping || jsonb_build_object(
    'accounts', jsonb_build_array(jsonb_build_object('label', '', 'id', account_id))
  );
alter table jobs alter column accounts set not null;
alter table jobs add check (cardinality(accounts) between 1 and 10);
alter table jobs drop column account_id;
-- Findings saved before this change name a transaction without its account.
delete from findings;
update jobs set status = 'queued', result = null where status in ('ready', 'running');
