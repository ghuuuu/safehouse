-- Correcting the tree after somebody is in it.
--
-- 0009 made the tree insert-only, and a real household found the cost on its
-- first evening: a daughter added as the child of one parent had no way to be
-- given the other, and a typo in a name was permanent. So the administrator
-- may now change a person's details, date a link as ended, and remove a link
-- entered by mistake.
--
-- **Admin only, for 0009's reason.** `family_circle` reads `relationships`
-- directly, so changing an edge changes who can see whose vault. Removing one
-- only ever takes access away, which is the safe direction, but it is still an
-- access-control change and it still belongs to the administrator.
--
-- **Column grants, not table grants.** An edge may be dated as ended and
-- nothing else: its ends, its kind and its parent type never change, because
-- "this edge became a different edge" is a removal and an insert, each of
-- which is checked on its own. A person's owner id never changes either, and
-- an owner's only editable column is the name the vault shows.
--
-- Owners are still never deleted (0009): a person who leaves is archived, and
-- their documents keep their filing.

grant update (given_name, family_name, born_on, died_on, sex) on people to safehouse_app;
--> statement-breakpoint

create policy people_edit on people for update to safehouse_app
using (perm.current_user_is_admin() and owner_id = any (array(select perm.visible_owner_ids())))
with check (perm.current_user_is_admin() and owner_id = any (array(select perm.visible_owner_ids())));
--> statement-breakpoint

grant update (display_name) on owners to safehouse_app;
--> statement-breakpoint

-- Person owners only, as for insert: a business is named on its own screen,
-- and the household's own row is named once, at first run.
create policy owners_edit on owners for update to safehouse_app
using (perm.current_user_is_admin() and kind = 'person' and id = any (array(select perm.visible_owner_ids())))
with check (perm.current_user_is_admin() and kind = 'person');
--> statement-breakpoint

grant update (ended_on) on relationships to safehouse_app;
--> statement-breakpoint

-- Both ends visible, mirroring `relationships_read` and `relationships_write`.
create policy relationships_end on relationships for update to safehouse_app
using (
  perm.current_user_is_admin()
  and from_owner_id = any (array(select perm.visible_owner_ids()))
  and to_owner_id = any (array(select perm.visible_owner_ids()))
)
with check (
  perm.current_user_is_admin()
  and from_owner_id = any (array(select perm.visible_owner_ids()))
  and to_owner_id = any (array(select perm.visible_owner_ids()))
);
--> statement-breakpoint

grant delete on relationships to safehouse_app;
--> statement-breakpoint

create policy relationships_remove on relationships for delete to safehouse_app
using (
  perm.current_user_is_admin()
  and from_owner_id = any (array(select perm.visible_owner_ids()))
  and to_owner_id = any (array(select perm.visible_owner_ids()))
);
--> statement-breakpoint

do $$
declare
  offender text;
begin
  -- Each policy has the expression its command needs: an update policy
  -- without `using` and `with check`, or a delete policy without `using`,
  -- allows everything its grant allows.
  select string_agg(polname, ', ' order by polname)
  into offender
  from pg_policy
  where polname in ('people_edit', 'owners_edit', 'relationships_end')
    and (polcmd <> 'w' or polqual is null or polwithcheck is null)
     or polname = 'relationships_remove' and (polcmd <> 'd' or polqual is null);

  if offender is not null then
    raise exception 'tree edit policy without its expression: %', offender;
  end if;

  if (
    select count(*) from pg_policy
    where polname in ('people_edit', 'owners_edit', 'relationships_end', 'relationships_remove')
  ) <> 4 then
    raise exception 'expected four tree edit policies';
  end if;

  -- Pinned to the text, for 0009's reason: widened to anybody who may file,
  -- the tests would still pass on a second-order fact about `visible_owner`.
  select string_agg(polname, ', ' order by polname)
  into offender
  from pg_policy
  where polname in ('people_edit', 'owners_edit', 'relationships_end', 'relationships_remove')
    and (
      pg_get_expr(polqual, polrelid) not like '%current_user_is_admin%'
      or (polwithcheck is not null and pg_get_expr(polwithcheck, polrelid) not like '%current_user_is_admin%')
    );

  if offender is not null then
    raise exception 'a tree edit policy no longer requires an admin: %', offender;
  end if;
end
$$;
