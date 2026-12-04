-- Order stories by when they first broke (published time) instead of latest update
UPDATE flash SET sort_at = json_extract(payload_json, '$.published_at') WHERE json_extract(payload_json, '$.published_at') IS NOT NULL;
