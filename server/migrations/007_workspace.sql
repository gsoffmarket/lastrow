alter table jobs drop constraint jobs_status_check;
alter table jobs add constraint jobs_status_check check (
  status in ('draft', 'awaiting_payment', 'queued', 'running', 'ready', 'failed', 'cancelled')
);

-- Events store what happened, and the interface decides how to say it.
delete from job_events;
alter table job_events drop column message;
alter table job_events add column code text not null;
alter table job_events add column counts int[] not null default '{}';
update jobs set error = 'history_unavailable' where error is not null;
