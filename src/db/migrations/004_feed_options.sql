-- Feed options: expect_domain for site-specific aggregator feeds
ALTER TABLE feed_source ADD COLUMN expect_domain TEXT;
