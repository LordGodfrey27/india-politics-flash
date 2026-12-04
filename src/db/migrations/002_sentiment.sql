-- Sentiment (tone of the reported event) for filtering
ALTER TABLE flash ADD COLUMN sentiment TEXT NOT NULL DEFAULT 'neutral';
CREATE INDEX flash_sentiment ON flash(sentiment);
