# Security and privacy notes

- Manifest V3; no background worker, content script, remote code, external connection, or host-wide permission.
- Capture is user-triggered from the extension popup using the temporary `activeTab` grant.
- Only the current visible tab is captured. The hostname is checked against an allowlist before capture.
- Screenshot bytes are sent only to Chrome Downloads after explicit user action; they are not uploaded.
- Local metadata stores a user-entered label/note, timestamp, and origin + pathname. Query strings and fragments are excluded.
- No DOM scraping, form-field inspection, authentication/session access, cookies, app storage, or page API calls.
- The user can clear stored records from the popup. Downloaded PNG files remain under the user's normal Downloads management.
- Do not use production transactions or sensitive customer data for QA screenshots. Prefer synthetic/demo data and redact screenshots before sharing externally.
