-- Public catalogue data the recommendation engine needs (relations, community
-- votes). Refetchable, local to this device: deliberately has no sync triggers.
CREATE TABLE IF NOT EXISTS reco_cache (
    media_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('meta', 'votes')),
    data TEXT NOT NULL,                  -- JSON; 'null' when the source does not know the id
    fetched_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    PRIMARY KEY (media_id, kind)
);
