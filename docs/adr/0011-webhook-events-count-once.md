# 0011. Each payment webhook event counts once

**Status:** accepted

## Context

Payment providers deliver webhooks at least once. Stripe retries any delivery that does not get a 2xx answer, for up to three days, and can deliver the same event twice at the same moment. A second "payment succeeded" must not confirm a booking twice or record a second payment. A webhook endpoint is also public, so anyone can post to it.

There are two more ways money can arrive for the wrong booking. A guest can start checkout twice, so two sessions are open for one booking. An old session can be paid after a new one was opened, so one booking is paid twice.

## Options

1. Trust the provider to deliver each event once, and make the handler fast.
2. Make every step idempotent and let the database decide what has already happened.

## Decision

Option 2.

- **Signature first.** The signature (Stripe's scheme: HMAC-SHA256 over `<timestamp>.<raw body>`, at most 5 minutes old) is checked over the bytes received, so the service starts with `rawBody` enabled. A failed check returns 400 and nothing is stored.
- **One row per event.** The event is inserted into `payment_events` under a unique `(provider, event_id)` index. If the row exists and `processed_at` is set, the request returns 200 with `duplicate: true` and nothing else happens. Two deliveries at once both reach the insert; the loser reads the winner's row.
- **Processed only when done.** The event is marked processed after the booking service has answered. If it times out or is down, the request returns 503 and the event stays unprocessed, so the provider's retry finishes it. This is safe because confirm and fail are idempotent in the booking service and the payment updates are conditional.
- **One open session per booking.** `idx_payments_open_per_booking` is a filtered unique index on `payments (booking_id) WHERE status = 'CREATED'`. A second checkout request returns the open session; two at once both try to insert, and the loser returns the winner's session.
- **One payment counts as paid.** `idx_payments_one_paid_per_booking` is a filtered unique index on `payments (booking_id) WHERE status = 'SUCCEEDED' AND refund_status IS NULL`. When a second payment for an already confirmed booking tries to become that payment, the index refuses it, and it is recorded as SUCCEEDED with a refund REQUIRED.
- **Money taken but no booking.** If confirm moves the booking to PENDING_REVIEW, or refuses with 422 because the booking is EXPIRED or FAILED, the payment is recorded with a refund REQUIRED and the reason ([ADR 0009](0009-late-payment-to-pending-review.md)).

## Consequences

- Replaying an event, by the provider or by an attacker who captured a request within the 5-minute window, changes nothing.
- An outage of the booking service delays a confirmation until the provider retries; it never loses one.
- The booking service publishes `booking.confirmed` before answering confirm. With RabbitMQ down, that answer can take longer than the client's 2-second timeout. The booking is confirmed, the payment service sees 503, and the retry completes the payment. The transactional outbox on the roadmap removes the wait.
- Only the mock provider exists today. It uses Stripe's signature scheme and event shape, so a Stripe gateway replaces session creation and signature checking without changing the handler.
