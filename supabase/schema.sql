-- World Travel Map: accounts, saved/visited places, friends, and travel parties.
-- Run this in the Supabase SQL editor (see SETUP.md). Re-running updates
-- functions, triggers, and policies and does not delete data.
--
-- The browser uses the anon key only. Row Level Security is what keeps
-- people out of data that is not theirs. Never put the service-role key
-- in the site or in git.
--
-- Leave the API "exposed schemas" list as the default (public only).
-- The private schema holds triggers and helpers and must stay off that list.

do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'auth') then
    raise exception 'auth schema not found. Run this script in the Supabase SQL editor.';
  end if;
end $$;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

comment on schema private is
  'Triggers and row-level helpers for the travel map. Not exposed via the Data API.';

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique,
  display_name text not null,
  created_at timestamptz not null default now(),
  constraint profiles_username_format check (username ~ '^[a-z0-9_]{3,20}$'),
  constraint profiles_display_name_len check (char_length(display_name) between 1 and 40)
);

create table if not exists public.place_marks (
  user_id uuid not null,
  place_id text not null,
  status text not null,
  updated_at timestamptz not null default now(),
  constraint place_marks_pkey primary key (user_id, place_id),
  constraint place_marks_user_id_fkey foreign key (user_id) references public.profiles (id) on delete cascade,
  constraint place_marks_place_id_len check (char_length(place_id) between 1 and 80),
  constraint place_marks_status_chk check (status in ('saved', 'visited'))
);

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null,
  addressee_id uuid not null,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint friendships_requester_id_fkey foreign key (requester_id) references public.profiles (id) on delete cascade,
  constraint friendships_addressee_id_fkey foreign key (addressee_id) references public.profiles (id) on delete cascade,
  constraint friendships_status_chk check (status in ('pending', 'accepted', 'declined')),
  constraint friendships_not_self check (requester_id <> addressee_id)
);

create unique index if not exists friendships_pair_uidx
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));

create table if not exists public.parties (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  name text not null,
  destination text,
  start_date date,
  end_date date,
  invite_code text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint parties_owner_id_fkey foreign key (owner_id) references public.profiles (id) on delete cascade,
  constraint parties_name_len check (char_length(btrim(name)) between 1 and 80),
  constraint parties_destination_len check (destination is null or char_length(destination) <= 120),
  constraint parties_dates_chk check (end_date is null or start_date is null or end_date >= start_date),
  constraint parties_code_chk check (invite_code ~ '^[a-f0-9]{12}$')
);

create table if not exists public.party_members (
  party_id uuid not null,
  user_id uuid not null,
  role text not null,
  status text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint party_members_pkey primary key (party_id, user_id),
  constraint party_members_party_id_fkey foreign key (party_id) references public.parties (id) on delete cascade,
  constraint party_members_user_id_fkey foreign key (user_id) references public.profiles (id) on delete cascade,
  constraint party_members_role_chk check (role in ('owner', 'member')),
  constraint party_members_status_chk check (status in ('invited', 'joined', 'declined'))
);

create table if not exists public.party_activities (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null,
  place_id text,
  title text not null,
  notes text,
  lat double precision,
  lon double precision,
  proposed_by uuid,
  status text not null default 'proposed',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint party_activities_party_id_fkey foreign key (party_id) references public.parties (id) on delete cascade,
  constraint party_activities_proposed_by_fkey foreign key (proposed_by) references public.profiles (id) on delete set null,
  constraint party_activities_place_id_len check (place_id is null or char_length(place_id) between 1 and 80),
  constraint party_activities_title_len check (char_length(btrim(title)) between 1 and 140),
  constraint party_activities_notes_len check (notes is null or char_length(notes) <= 2000),
  constraint party_activities_status_chk check (status in ('proposed', 'done')),
  constraint party_activities_lat_chk check (lat is null or (lat >= -90 and lat <= 90)),
  constraint party_activities_lon_chk check (lon is null or (lon >= -180 and lon <= 180)),
  constraint party_activities_coords_chk check ((lat is null and lon is null) or (lat is not null and lon is not null))
);

create table if not exists public.activity_rsvps (
  activity_id uuid not null,
  user_id uuid not null,
  status text not null default 'going',
  created_at timestamptz not null default now(),
  constraint activity_rsvps_pkey primary key (activity_id, user_id),
  constraint activity_rsvps_activity_id_fkey foreign key (activity_id) references public.party_activities (id) on delete cascade,
  constraint activity_rsvps_user_id_fkey foreign key (user_id) references public.profiles (id) on delete cascade,
  constraint activity_rsvps_status_chk check (status = 'going')
);

create index if not exists place_marks_place_idx on public.place_marks (place_id);
create index if not exists friendships_requester_idx on public.friendships (requester_id);
create index if not exists friendships_addressee_idx on public.friendships (addressee_id);
create index if not exists party_members_user_idx on public.party_members (user_id);
create index if not exists party_activities_party_idx on public.party_activities (party_id);
create index if not exists activity_rsvps_user_idx on public.activity_rsvps (user_id);

comment on table public.place_marks is
  'place_id matches an id in data/world_places.json. There is no foreign key; the place list lives in the static site.';
comment on column public.place_marks.status is
  'saved = want to go, visited = been there. Accepted friends can read these rows.';

-- ---------------------------------------------------------------------------
-- private helpers (used by policies; not callable through the Data API)
-- ---------------------------------------------------------------------------

create or replace function private.are_friends(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select a is not null and b is not null and exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and (
        (f.requester_id = a and f.addressee_id = b)
        or (f.requester_id = b and f.addressee_id = a)
      )
  );
$$;

create or replace function private.friend_link(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select a is not null and b is not null and a <> b and exists (
    select 1 from public.friendships f
    where (f.requester_id = a and f.addressee_id = b)
       or (f.requester_id = b and f.addressee_id = a)
  );
$$;

create or replace function private.shares_party(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select a is not null and b is not null and a <> b and exists (
    select 1
    from public.party_members ma
    join public.party_members mb on mb.party_id = ma.party_id
    where ma.user_id = a
      and mb.user_id = b
      and ma.status in ('joined', 'invited')
      and mb.status in ('joined', 'invited')
  );
$$;

create or replace function private.is_party_member(p_party uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.party_members m
    where m.party_id = p_party
      and m.user_id = auth.uid()
      and m.status in ('joined', 'invited')
  );
$$;

create or replace function private.is_party_joined(p_party uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.party_members m
    where m.party_id = p_party
      and m.user_id = auth.uid()
      and m.status = 'joined'
  );
$$;

create or replace function private.is_party_owner(p_party uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.parties p
    where p.id = p_party and p.owner_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  requested text := lower(btrim(coalesce(meta->>'username', '')));
  candidate text;
  dname text;
  n int := 0;
begin
  if requested <> '' then
    if requested !~ '^[a-z0-9_]{3,20}$' then
      raise exception 'Username must be 3-20 characters: lowercase letters, numbers, underscore';
    end if;
    if exists (select 1 from public.profiles where username = requested) then
      raise exception 'That username is taken';
    end if;
    candidate := requested;
  else
    candidate := 'user_' || substr(replace(new.id::text, '-', ''), 1, 8);
    while exists (select 1 from public.profiles where username = candidate) loop
      n := n + 1;
      candidate := 'user_' || substr(replace(new.id::text, '-', ''), 1, 6) || n::text;
      if n > 50 then
        candidate := 'user_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
        exit;
      end if;
    end loop;
  end if;

  dname := btrim(coalesce(meta->>'display_name', ''));
  if dname = '' and new.email is not null then
    dname := split_part(new.email, '@', 1);
  end if;
  if dname = '' then
    dname := candidate;
  end if;
  if char_length(dname) > 40 then
    dname := left(dname, 40);
  end if;

  insert into public.profiles (id, username, display_name)
  values (new.id, candidate, dname);
  return new;
end;
$$;

create or replace function private.profiles_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.id <> old.id then
    raise exception 'Cannot change profile id';
  end if;
  new.username := lower(btrim(coalesce(new.username, '')));
  new.display_name := btrim(coalesce(new.display_name, ''));
  if new.username !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'Username must be 3-20 characters: lowercase letters, numbers, underscore';
  end if;
  if char_length(new.display_name) < 1 or char_length(new.display_name) > 40 then
    raise exception 'Display name must be 1-40 characters';
  end if;
  return new;
end;
$$;

create or replace function private.place_marks_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;
  if tg_op = 'UPDATE' and old.user_id <> auth.uid() then
    raise exception 'Not your place';
  end if;
  new.user_id := auth.uid();
  new.place_id := btrim(coalesce(new.place_id, ''));
  if new.status not in ('saved', 'visited') then
    raise exception 'Status must be saved or visited';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function private.parties_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  i int := 0;
  code text;
begin
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.owner_id := old.owner_id;
    new.invite_code := old.invite_code;
    new.created_at := old.created_at;
  end if;
  new.name := btrim(coalesce(new.name, ''));
  if char_length(new.name) < 1 or char_length(new.name) > 80 then
    raise exception 'Party name must be 1-80 characters';
  end if;
  if new.destination is not null then
    new.destination := nullif(btrim(new.destination), '');
  end if;
  if new.destination is not null and char_length(new.destination) > 120 then
    raise exception 'Destination must be 120 characters or fewer';
  end if;
  if new.start_date is not null and new.end_date is not null and new.end_date < new.start_date then
    raise exception 'End date is before the start date';
  end if;
  if tg_op = 'INSERT' then
    loop
      code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
      exit when not exists (select 1 from public.parties where invite_code = code);
      i := i + 1;
      if i > 5 then
        raise exception 'Could not make an invite code';
      end if;
    end loop;
    new.invite_code := code;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function private.party_members_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  owner uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;
  if tg_op = 'UPDATE' then
    if new.party_id <> old.party_id or new.user_id <> old.user_id then
      raise exception 'Cannot move a membership';
    end if;
    if new.role <> old.role then
      raise exception 'Cannot change roles';
    end if;
  end if;
  if new.role = 'owner' then
    select p.owner_id into owner from public.parties p where p.id = new.party_id;
    if owner is distinct from new.user_id then
      raise exception 'Owner mismatch';
    end if;
  end if;
  if tg_op = 'INSERT' and new.role = 'member' and new.status = 'invited' and new.user_id = auth.uid() then
    raise exception 'Use an invite code to join';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function private.party_activities_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;
  if not private.is_party_joined(new.party_id) then
    raise exception 'Join the party first';
  end if;
  if tg_op = 'INSERT' then
    new.proposed_by := auth.uid();
    if new.status is null or new.status not in ('proposed', 'done') then
      new.status := 'proposed';
    end if;
  else
    new.id := old.id;
    new.party_id := old.party_id;
    new.proposed_by := old.proposed_by;
    new.created_at := old.created_at;
    if old.proposed_by is not null and old.proposed_by <> auth.uid() then
      if new.title is distinct from old.title
         or new.notes is distinct from old.notes
         or new.place_id is distinct from old.place_id
         or new.lat is distinct from old.lat
         or new.lon is distinct from old.lon then
        raise exception 'Only the person who proposed this can edit it';
      end if;
    end if;
  end if;
  new.title := btrim(coalesce(new.title, ''));
  if new.notes is not null then
    new.notes := nullif(btrim(new.notes), '');
  end if;
  if new.place_id is not null then
    new.place_id := nullif(btrim(new.place_id), '');
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function private.activity_rsvps_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  pid uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;
  if tg_op = 'UPDATE' and (new.activity_id <> old.activity_id or new.user_id <> old.user_id) then
    raise exception 'Cannot move an RSVP';
  end if;
  new.user_id := auth.uid();
  new.status := 'going';
  select a.party_id into pid from public.party_activities a where a.id = new.activity_id;
  if pid is null or not private.is_party_joined(pid) then
    raise exception 'Join the party first';
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard
  before insert or update on public.profiles
  for each row execute function private.profiles_guard();

drop trigger if exists place_marks_guard on public.place_marks;
create trigger place_marks_guard
  before insert or update on public.place_marks
  for each row execute function private.place_marks_guard();

drop trigger if exists parties_guard on public.parties;
create trigger parties_guard
  before insert or update on public.parties
  for each row execute function private.parties_guard();

drop trigger if exists party_members_guard on public.party_members;
create trigger party_members_guard
  before insert or update on public.party_members
  for each row execute function private.party_members_guard();

drop trigger if exists party_activities_guard on public.party_activities;
create trigger party_activities_guard
  before insert or update on public.party_activities
  for each row execute function private.party_activities_guard();

drop trigger if exists activity_rsvps_guard on public.activity_rsvps;
create trigger activity_rsvps_guard
  before insert or update on public.activity_rsvps
  for each row execute function private.activity_rsvps_guard();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- A signed-in person can read their own rows, places shared by accepted
-- friends, and parties they belong to (invited or joined). Writes are
-- narrower: marks and RSVPs are personal, party edits require membership.
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.place_marks enable row level security;
alter table public.friendships enable row level security;
alter table public.parties enable row level security;
alter table public.party_members enable row level security;
alter table public.party_activities enable row level security;
alter table public.activity_rsvps enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or private.friend_link(auth.uid(), id)
    or private.shares_party(auth.uid(), id)
  );

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists place_marks_select on public.place_marks;
create policy place_marks_select on public.place_marks
  for select to authenticated
  using (user_id = auth.uid() or private.are_friends(auth.uid(), user_id));

drop policy if exists place_marks_insert on public.place_marks;
create policy place_marks_insert on public.place_marks
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists place_marks_update on public.place_marks;
create policy place_marks_update on public.place_marks
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists place_marks_delete on public.place_marks;
create policy place_marks_delete on public.place_marks
  for delete to authenticated
  using (user_id = auth.uid());

-- Friend rows are readable by either person. Changes go through the
-- request_friend / respond_friend / remove_friend functions.
drop policy if exists friendships_select on public.friendships;
create policy friendships_select on public.friendships
  for select to authenticated
  using (requester_id = auth.uid() or addressee_id = auth.uid());

drop policy if exists parties_select on public.parties;
create policy parties_select on public.parties
  for select to authenticated
  using (owner_id = auth.uid() or private.is_party_member(id));

drop policy if exists parties_update on public.parties;
create policy parties_update on public.parties
  for update to authenticated
  using (private.is_party_joined(id))
  with check (private.is_party_joined(id));

drop policy if exists parties_delete on public.parties;
create policy parties_delete on public.parties
  for delete to authenticated
  using (owner_id = auth.uid());

drop policy if exists party_members_select on public.party_members;
create policy party_members_select on public.party_members
  for select to authenticated
  using (user_id = auth.uid() or private.is_party_member(party_id));

drop policy if exists party_members_insert on public.party_members;
create policy party_members_insert on public.party_members
  for insert to authenticated
  with check (
    user_id <> auth.uid()
    and role = 'member'
    and status = 'invited'
    and private.is_party_joined(party_id)
  );

drop policy if exists party_members_update_self on public.party_members;
create policy party_members_update_self on public.party_members
  for update to authenticated
  using (user_id = auth.uid() and role = 'member' and status = 'invited')
  with check (user_id = auth.uid() and role = 'member' and status in ('joined', 'declined'));

drop policy if exists party_members_update_invite on public.party_members;
create policy party_members_update_invite on public.party_members
  for update to authenticated
  using (
    user_id <> auth.uid()
    and role = 'member'
    and status in ('invited', 'declined')
    and private.is_party_joined(party_id)
  )
  with check (
    user_id <> auth.uid()
    and role = 'member'
    and status = 'invited'
    and private.is_party_joined(party_id)
  );

drop policy if exists party_members_delete on public.party_members;
create policy party_members_delete on public.party_members
  for delete to authenticated
  using (
    (user_id = auth.uid() and role <> 'owner')
    or (private.is_party_owner(party_id) and user_id <> auth.uid())
  );

drop policy if exists party_activities_select on public.party_activities;
create policy party_activities_select on public.party_activities
  for select to authenticated
  using (private.is_party_member(party_id));

drop policy if exists party_activities_insert on public.party_activities;
create policy party_activities_insert on public.party_activities
  for insert to authenticated
  with check (private.is_party_joined(party_id));

drop policy if exists party_activities_update on public.party_activities;
create policy party_activities_update on public.party_activities
  for update to authenticated
  using (private.is_party_joined(party_id))
  with check (private.is_party_joined(party_id));

drop policy if exists party_activities_delete on public.party_activities;
create policy party_activities_delete on public.party_activities
  for delete to authenticated
  using (proposed_by = auth.uid() or private.is_party_owner(party_id));

drop policy if exists activity_rsvps_select on public.activity_rsvps;
create policy activity_rsvps_select on public.activity_rsvps
  for select to authenticated
  using (
    exists (
      select 1 from public.party_activities a
      where a.id = activity_id and private.is_party_member(a.party_id)
    )
  );

drop policy if exists activity_rsvps_insert on public.activity_rsvps;
create policy activity_rsvps_insert on public.activity_rsvps
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.party_activities a
      where a.id = activity_id and private.is_party_joined(a.party_id)
    )
  );

drop policy if exists activity_rsvps_update on public.activity_rsvps;
create policy activity_rsvps_update on public.activity_rsvps
  for update to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.party_activities a
      where a.id = activity_id and private.is_party_joined(a.party_id)
    )
  );

drop policy if exists activity_rsvps_delete on public.activity_rsvps;
create policy activity_rsvps_delete on public.activity_rsvps
  for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from public.party_activities a
      where a.id = activity_id and private.is_party_joined(a.party_id)
    )
  );

-- ---------------------------------------------------------------------------
-- Functions the browser calls (remote procedure calls)
-- ---------------------------------------------------------------------------

create or replace function public.lookup_user(p_username text)
returns table (id uuid, username text, display_name text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.username, p.display_name
  from public.profiles p
  where p.username = lower(btrim(coalesce(p_username, '')))
    and lower(btrim(coalesce(p_username, ''))) ~ '^[a-z0-9_]{3,20}$'
  limit 1;
$$;

create or replace function public.preview_party(p_code text)
returns table (
  id uuid,
  name text,
  destination text,
  start_date date,
  end_date date,
  member_count int
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.name, p.destination, p.start_date, p.end_date,
    (
      select count(*)::int from public.party_members m
      where m.party_id = p.id and m.status = 'joined'
    )
  from public.parties p
  where p.invite_code = lower(btrim(coalesce(p_code, '')))
  limit 1;
$$;

create or replace function public.request_friend(p_username text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  uname text := lower(btrim(coalesce(p_username, '')));
  other uuid;
  fid uuid;
  req uuid;
  addy uuid;
  st text;
begin
  if uid is null then
    raise exception 'Sign in first';
  end if;
  if uname !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'Username must be 3-20 characters: lowercase letters, numbers, underscore';
  end if;
  select p.id into other from public.profiles p where p.username = uname;
  if other is null then
    raise exception 'No one uses that username';
  end if;
  if other = uid then
    raise exception 'You cannot add yourself';
  end if;

  select f.id, f.requester_id, f.addressee_id, f.status
    into fid, req, addy, st
  from public.friendships f
  where (f.requester_id = uid and f.addressee_id = other)
     or (f.requester_id = other and f.addressee_id = uid);

  if found then
    if st = 'accepted' then
      raise exception 'You are already friends';
    end if;
    if st = 'pending' and addy = uid then
      update public.friendships
        set status = 'accepted', updated_at = now()
        where id = fid;
      return fid;
    end if;
    if st = 'pending' and req = uid then
      return fid;
    end if;
    update public.friendships
      set requester_id = uid, addressee_id = other, status = 'pending', updated_at = now()
      where id = fid;
    return fid;
  end if;

  insert into public.friendships (requester_id, addressee_id, status)
  values (uid, other, 'pending')
  returning id into fid;
  return fid;
end;
$$;

create or replace function public.respond_friend(p_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  n int;
begin
  if uid is null then
    raise exception 'Sign in first';
  end if;
  update public.friendships
    set status = case when p_accept then 'accepted' else 'declined' end,
        updated_at = now()
    where id = p_id and addressee_id = uid and status = 'pending';
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'No pending request to answer';
  end if;
end;
$$;

create or replace function public.remove_friend(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  n int;
begin
  if uid is null then
    raise exception 'Sign in first';
  end if;
  delete from public.friendships f
  where f.id = p_id
    and (
      (f.status = 'pending' and f.requester_id = uid)
      or (f.status in ('accepted', 'declined') and (f.requester_id = uid or f.addressee_id = uid))
    );
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'Nothing to remove';
  end if;
end;
$$;

create or replace function public.create_party(
  p_name text,
  p_destination text,
  p_start date,
  p_end date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  pid uuid;
begin
  if uid is null then
    raise exception 'Sign in first';
  end if;
  insert into public.parties (owner_id, name, destination, start_date, end_date)
  values (
    uid,
    coalesce(p_name, ''),
    nullif(btrim(coalesce(p_destination, '')), ''),
    p_start,
    p_end
  )
  returning id into pid;
  insert into public.party_members (party_id, user_id, role, status)
  values (pid, uid, 'owner', 'joined');
  return pid;
end;
$$;

create or replace function public.join_party_by_code(p_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  code text := lower(btrim(coalesce(p_code, '')));
  pid uuid;
begin
  if uid is null then
    raise exception 'Sign in first';
  end if;
  if code !~ '^[a-f0-9]{12}$' then
    raise exception 'No party with that code';
  end if;
  select p.id into pid from public.parties p where p.invite_code = code;
  if pid is null then
    raise exception 'No party with that code';
  end if;
  insert into public.party_members (party_id, user_id, role, status)
  values (pid, uid, 'member', 'joined')
  on conflict (party_id, user_id) do update
    set status = 'joined',
        role = case when party_members.role = 'owner' then 'owner' else excluded.role end,
        updated_at = now();
  return pid;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants. anon can only look up a username and preview an invite code.
-- ---------------------------------------------------------------------------

revoke all on table public.profiles from public, anon, authenticated;
revoke all on table public.place_marks from public, anon, authenticated;
revoke all on table public.friendships from public, anon, authenticated;
revoke all on table public.parties from public, anon, authenticated;
revoke all on table public.party_members from public, anon, authenticated;
revoke all on table public.party_activities from public, anon, authenticated;
revoke all on table public.activity_rsvps from public, anon, authenticated;

grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.place_marks to authenticated;
grant select on public.friendships to authenticated;
grant select, update, delete on public.parties to authenticated;
grant select, insert, update, delete on public.party_members to authenticated;
grant select, insert, update, delete on public.party_activities to authenticated;
grant select, insert, update, delete on public.activity_rsvps to authenticated;

revoke all on function public.lookup_user(text) from public;
revoke all on function public.preview_party(text) from public;
revoke all on function public.request_friend(text) from public;
revoke all on function public.respond_friend(uuid, boolean) from public;
revoke all on function public.remove_friend(uuid) from public;
revoke all on function public.create_party(text, text, date, date) from public;
revoke all on function public.join_party_by_code(text) from public;

grant execute on function public.lookup_user(text) to anon, authenticated;
grant execute on function public.preview_party(text) to anon, authenticated;
grant execute on function public.request_friend(text) to authenticated;
grant execute on function public.respond_friend(uuid, boolean) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;
grant execute on function public.create_party(text, text, date, date) to authenticated;
grant execute on function public.join_party_by_code(text) to authenticated;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated;
revoke all on function private.handle_new_user() from authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema private to supabase_auth_admin;
    grant execute on function private.handle_new_user() to supabase_auth_admin;
  end if;
end $$;

notify pgrst, 'reload schema';
