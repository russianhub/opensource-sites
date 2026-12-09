CREATE TABLE IF NOT EXISTS trial_starts (
  day INTEGER NOT NULL,
  ip TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, ip)
);

CREATE TABLE IF NOT EXISTS voice_requests (
  id TEXT PRIMARY KEY,
  ip TEXT NOT NULL,
  happened_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS voice_requests_by_ip ON voice_requests (ip, happened_at);
CREATE INDEX IF NOT EXISTS voice_requests_by_time ON voice_requests (happened_at);

CREATE TABLE IF NOT EXISTS voice_ai_budget (
  day INTEGER PRIMARY KEY,
  count INTEGER NOT NULL
);
