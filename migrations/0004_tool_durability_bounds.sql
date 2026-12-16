-- Keep maximum and remaining durability distinct. Unknown durability stays NULL.
ALTER TABLE inventory.tool_instances
  ADD COLUMN uses_max INTEGER;

ALTER TABLE inventory.tool_instances
  ADD CONSTRAINT tool_instances_durability_bounds_check
  CHECK (
    (uses_max IS NULL AND uses_remaining IS NULL)
    OR (
      uses_max IS NOT NULL
      AND uses_remaining IS NOT NULL
      AND uses_max >= 0
      AND uses_remaining >= 0
      AND uses_remaining <= uses_max
    )
  );
