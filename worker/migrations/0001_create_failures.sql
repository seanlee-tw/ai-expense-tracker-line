CREATE TABLE failures (
    event_key TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    code TEXT NOT NULL,
    reason TEXT NOT NULL,
    attempts INTEGER NOT NULL,
    from_dlq INTEGER NOT NULL DEFAULT 0,
    first_at INTEGER NOT NULL,
    received_at INTEGER NOT NULL,
    queue_expires_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0,
    receipt TEXT NOT NULL,
    encrypted_event TEXT
);

CREATE INDEX failure_status
ON failures(resolved, first_at, event_key);
