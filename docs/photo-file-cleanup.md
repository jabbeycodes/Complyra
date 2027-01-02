# Clearing photo files that have no record

A photo file is stored first and its record is written second. If the record is refused, the app deletes the file again. If that delete fails, the file stays in the private `individual-photos` bucket with no record. It may show a person who has not consented, so delete it; do not keep it.

## How to find them

- **Activity:** `individual.photo_cleanup_pending`. The entry names the file.
- **Database:** this also finds files left by a closed browser or a lost connection, which write no Activity entry. Run it after each release that touches photos, and at least monthly.

```sql
select o.name, o.created_at
from storage.objects o
where o.bucket_id = 'individual-photos'
  and o.created_at < now() - interval '1 hour' -- leave uploads in progress alone
  and not exists (select 1 from public.individual_photos p where p.storage_path = o.name)
order by o.created_at;
```

## How to clear them

1. Run the query. Only delete a file it lists. A file named in Activity but missing from the list is already gone, or has a record and must be kept.
2. Delete it in the Supabase dashboard (Storage, `individual-photos`) or through the Storage API. Do not delete rows from `storage.objects` with SQL: hosted refuses it, and it would leave the file behind.
3. Run the query again. It should return nothing.
