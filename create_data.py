import os

# Step 1: Automatically create the two folders ("New Folder")
os.makedirs("data", exist_ok=True)
os.makedirs("eval", exist_ok=True)

# Step 2: Our 4 mini company documents (filename -> text inside)
docs = {
    "data/hr_policy_2025.md": """# NovaTech HR Policy (2025 Edition)

## Leave Policy
Full-time employees receive 12 paid sick days and 15 annual vacation days per year.
Unused vacation days expire on December 31 each year.

## Remote Work Policy
Employees may work from home up to 2 days per week (Tuesday and Thursday).
Laptop stipends are capped at $800 every three years under policy code POL-201.
""",

    "data/hr_policy_2026.md": """# NovaTech HR Policy (2026 Edition)

## Leave Policy
Effective January 2026, full-time employees receive 18 paid sick days and 20 annual vacation days per year.
Up to 5 unused vacation days can now roll over into the next year.

## Remote Work Policy
Employees may work from home up to 3 days per week on any days approved by their manager.
Laptop stipends increased to $1,500 every two years under updated policy code POL-409.
Emergency family leave grants 10 fully paid days with zero prior notice required.
""",

    "data/error_codes.md": """# NovaTech Cloud — Error Code Troubleshooting Manual (2026)

## ERR-504-GW (Gateway Timeout)
Occurs when the API Gateway waits more than 30 seconds for an upstream microservice.
Fix: Increase gateway timeout to 60s in `gateway.yaml` and restart service `svc-edge-01`.

## ERR-504-DB (Database Pool Exhausted)
Occurs when all 100 PostgreSQL connections are busy for over 15 seconds.
Fix: Scale read replicas or raise `max_pool_size` to 200 in `db_config.toml`.

## ERR-402-AUTH (Expired Signing Key)
Occurs when JWT signing key `KEY-8821` expires without rotation.
Fix: Run `novactl auth rotate-key --force` and clear Redis cache.
""",

    "data/pricing_faq.md": """# NovaTech Cloud — Pricing & Billing FAQ (2026)

## Subscription Plans
| Plan | Monthly Price | API Calls / Month | Support SLA |
| :--- | :--- | :--- | :--- |
| Starter | $0 (Free) | 10,000 | Community Forum |
| Pro | $49 / month | 500,000 | 24-hour Email |
| Enterprise | $299 / month | Unlimited | 1-hour Dedicated Slack |

## Refund & Cancellation Rules
Annual plans qualify for a 100% refund within 14 days of purchase under billing code BILL-14D.
Monthly plans can be canceled anytime, and access continues until the end of the billing cycle.
Non-profit organizations receive a 40% discount on Pro and Enterprise plans after verification.
"""
}

# Step 3: Loop through all 4 docs and save each one to disk
for path, content in docs.items():
    with open(path, "w", encoding="utf-8") as f:
        f.write(content.strip() + "\n")

print("Done! Created data/ with 4 files and an empty eval/ folder.")