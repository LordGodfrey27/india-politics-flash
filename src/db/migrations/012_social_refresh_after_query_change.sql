-- Meltwater boolean query changed: refetch social now and drop posts no longer returned by the search window
DELETE FROM social_post WHERE fetched_at < datetime('now', '-1 minute');
DELETE FROM meta WHERE k = 'social_last_poll';
