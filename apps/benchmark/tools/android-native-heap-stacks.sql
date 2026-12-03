-- Run on a single-process heapprofd trace (optionally bundled with matching ELF symbols).
-- Signed size sums malloc minus free across the captured interval. These are sample estimates.
SELECT p.pid, a.heap_name, count(*) AS allocation_rows,
       min(a.ts) / 1000000 AS first_dump_boot_ms,
       max(a.ts) / 1000000 AS last_dump_boot_ms,
       sum(a.size) AS net_sampled_bytes
FROM heap_profile_allocation a JOIN process p USING (upid)
GROUP BY p.pid, a.heap_name;

SELECT name, idx, value FROM stats
WHERE value > 0 AND (name GLOB '*heapprofd*' OR severity IN ('error', 'data_loss'))
ORDER BY name, idx;

WITH RECURSIVE
  walks(root, id, depth) AS (
    SELECT DISTINCT callsite_id, callsite_id, 0 FROM heap_profile_allocation
    UNION ALL
    SELECT walks.root, callsite.parent_id, walks.depth + 1
    FROM walks JOIN stack_profile_callsite AS callsite ON callsite.id = walks.id
    WHERE callsite.parent_id IS NOT NULL
  ),
  app_frames AS (
    SELECT walks.root, substr(mapping.name, instr(mapping.name, '!lib') + 1) AS library,
           row_number() OVER (PARTITION BY walks.root ORDER BY walks.depth) AS proximity
    FROM walks JOIN stack_profile_callsite AS callsite ON callsite.id = walks.id
    JOIN stack_profile_frame AS frame ON frame.id = callsite.frame_id
    JOIN stack_profile_mapping AS mapping ON mapping.id = frame.mapping
    WHERE mapping.name GLOB '*base.apk!lib*' AND mapping.name NOT GLOB '*base.apk!libc++_shared.so'
  ),
  totals AS (
    SELECT callsite_id, sum(size) AS bytes FROM heap_profile_allocation GROUP BY callsite_id
  )
SELECT coalesce(app_frames.library, 'system or unresolved') AS nearest_app_library,
       count(*) AS callsites, sum(totals.bytes) AS net_sampled_bytes
FROM totals LEFT JOIN app_frames ON app_frames.root = totals.callsite_id AND app_frames.proximity = 1
GROUP BY nearest_app_library ORDER BY net_sampled_bytes DESC;

WITH RECURSIVE
  retained AS (
    SELECT callsite_id, sum(size) AS bytes, sum(count) AS sampled_objects
    FROM heap_profile_allocation
    WHERE heap_name = 'libc.malloc'
    GROUP BY callsite_id
    HAVING sum(size) > 0
    ORDER BY bytes DESC LIMIT 50
  ),
  ancestors(root, id, depth) AS (
    SELECT callsite_id, callsite_id, 0 FROM retained
    UNION ALL
    SELECT ancestors.root, callsite.parent_id, ancestors.depth + 1
    FROM ancestors
    JOIN stack_profile_callsite AS callsite ON callsite.id = ancestors.id
    WHERE callsite.parent_id IS NOT NULL
  ),
  functions AS (
    SELECT symbol_set_id, name FROM stack_profile_symbol WHERE id = symbol_set_id
  )
SELECT retained.callsite_id, retained.bytes, retained.sampled_objects,
       ancestors.depth,
       CASE WHEN mapping.name GLOB '*base.apk!lib*' THEN substr(mapping.name, instr(mapping.name, '!lib') + 1)
            WHEN mapping.name GLOB '/data/app/*' THEN '[APK companion mapping]'
            ELSE mapping.name END AS mapping,
       frame.rel_pc,
       coalesce(functions.name, frame.deobfuscated_name, frame.name) AS symbol
FROM retained JOIN ancestors ON ancestors.root = retained.callsite_id
JOIN stack_profile_callsite AS callsite ON callsite.id = ancestors.id
JOIN stack_profile_frame AS frame ON frame.id = callsite.frame_id
JOIN stack_profile_mapping AS mapping ON mapping.id = frame.mapping
LEFT JOIN functions USING (symbol_set_id)
ORDER BY retained.bytes DESC, retained.callsite_id, ancestors.depth;
