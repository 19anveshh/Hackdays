# NovaTech Cloud — Error Code Troubleshooting Manual (2026)

## ERR-504-GW (Gateway Timeout)
Occurs when the API Gateway waits more than 30 seconds for an upstream microservice.
Fix: Increase gateway timeout to 60s in `gateway.yaml` and restart service `svc-edge-01`.

## ERR-504-DB (Database Pool Exhausted)
Occurs when all 100 PostgreSQL connections are busy for over 15 seconds.
Fix: Scale read replicas or raise `max_pool_size` to 200 in `db_config.toml`.

## ERR-402-AUTH (Expired Signing Key)
Occurs when JWT signing key `KEY-8821` expires without rotation.
Fix: Run `novactl auth rotate-key --force` and clear Redis cache.
