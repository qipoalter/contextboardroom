# RoomPilot pilot report — synthetic demo data

RoomPilot is an existing room-booking web app already running in a private
pilot at 3 coworking spaces. These numbers are invented for the demo and are
the source for every figure in the team task.

- Active pilot users in the last 14 days: 86.
- Completed bookings in the pilot: 412.
- Landing-page waitlist: 1,248 people.
- Proposed next invite batch: 300 waitlist users this Friday.
- Payment attempts: 447; failed payments: 33 (7.4%).
- Support tickets in the pilot: 19; 11 were about failed-payment retry.
- Duplicate pending holds created by payment retry: 12 cases.
- Load test: 600 concurrent sessions passed with 0.8% errors.
- Known issue: retrying a failed payment can create a duplicate pending hold, so the room looks unavailable until the hold expires.
- Decision needed: invite the next 300 waitlist users this Friday only if payment retry is safe and support is ready.
