-- Prisma distinguishes BIGINT from INTEGER. SQLite STRICT tables reject the
-- BIGINT spelling, so preserve the storage type and range with explicit checks.
BEGIN IMMEDIATE;

CREATE TABLE accounts_new (
    id TEXT NOT NULL PRIMARY KEY CHECK (typeof(id) = 'text'),
    balance BIGINT NOT NULL DEFAULT 0 CHECK (
        typeof(balance) = 'integer' AND balance BETWEEN 0 AND 9007199254740991
    )
);

INSERT INTO accounts_new (id, balance) SELECT id, balance FROM accounts;
DROP TABLE accounts;
ALTER TABLE accounts_new RENAME TO accounts;

COMMIT;
