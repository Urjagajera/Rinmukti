-- M52: the role whose tour this person has finished or skipped. A new role brings its own tour.
alter table members add column tour_role text;
alter table sellers add column owner_tour_role text;   -- the owner who registered is not in members
