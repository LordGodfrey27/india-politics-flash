-- Per-item publisher for aggregator feeds (e.g. Google News): the real publisher, not the aggregator
ALTER TABLE raw_article ADD COLUMN source_name TEXT;
ALTER TABLE raw_article ADD COLUMN source_domain TEXT;
