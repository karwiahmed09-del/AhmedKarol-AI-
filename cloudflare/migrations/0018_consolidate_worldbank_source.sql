-- Consolidate the legacy "World Bank" alias into the canonical WORLDBANK source.
-- Preserve richer legacy fields and reattach learned observations before removing duplicate rows.

UPDATE opportunities AS canonical
SET
  buyer = COALESCE(NULLIF(canonical.buyer, ''), (
    SELECT NULLIF(legacy.buyer, '') FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  )),
  category = COALESCE(NULLIF(canonical.category, ''), (
    SELECT NULLIF(legacy.category, '') FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  )),
  region = COALESCE(NULLIF(canonical.region, ''), (
    SELECT NULLIF(legacy.region, '') FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  )),
  estimated_value = COALESCE(NULLIF(canonical.estimated_value, ''), (
    SELECT NULLIF(legacy.estimated_value, '') FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  )),
  summary = COALESCE(NULLIF(canonical.summary, ''), (
    SELECT NULLIF(legacy.summary, '') FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  ))
WHERE canonical.source = 'WORLDBANK'
  AND EXISTS (
    SELECT 1 FROM opportunities legacy
    WHERE legacy.source = 'World Bank' AND legacy.source_id = canonical.source_id
  );

UPDATE intelligence_observations
SET opportunity_id = (
  SELECT canonical.id
  FROM opportunities legacy
  JOIN opportunities canonical ON canonical.source = 'WORLDBANK'
    AND canonical.source_id = legacy.source_id
  WHERE legacy.id = intelligence_observations.opportunity_id
)
WHERE opportunity_id IN (
  SELECT legacy.id FROM opportunities legacy
  JOIN opportunities canonical ON canonical.source = 'WORLDBANK'
    AND canonical.source_id = legacy.source_id
  WHERE legacy.source = 'World Bank'
);

UPDATE intelligence_observations
SET source = 'WORLDBANK'
WHERE source = 'World Bank';

DELETE FROM opportunities
WHERE source = 'World Bank'
  AND EXISTS (
    SELECT 1 FROM opportunities canonical
    WHERE canonical.source = 'WORLDBANK'
      AND canonical.source_id = opportunities.source_id
  );

UPDATE opportunities SET source = 'WORLDBANK' WHERE source = 'World Bank';
