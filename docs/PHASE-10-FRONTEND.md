# Phase 10 frontend handoff

Reviews, in-app notifications, Firebase Cloud Messaging for web, admin statistics, and recent business activity. The API prefix is `/api/v1`. Successful JSON responses use `{ "data": ... }`. Errors use `{ "error": { "code", "message", "details" } }`. Protected routes need `Authorization: Bearer <ACCESS_TOKEN>`.

Cursor pages accept `pageSize` from 1 to 100, default 25. A page is `{ "items": [...], "nextCursor": "<cursor or null>" }`. Pass `nextCursor` back as `cursor`. Do not construct cursors in the client.

## Reviews

Reviews are optional. An order can close with no review. Only a TOOL review of a physical unit is supported. There is no provider, owner, delivery, or technician review.

`POST /orders/:orderId/items/:orderItemId/reviews` — CLIENT. The order must be `CLOSED` and the order item must belong to the caller. `unitId` must be the unit on that order item. One review per order item per customer.

```json
{ "unitId": "uuid", "rating": 5, "comment": "Optional, up to 2000 characters" }
```

`rating` is required and must be an integer from 1 to 5. `comment` may be omitted. A duplicate returns HTTP 409 and message `REVIEW_ALREADY_EXISTS`. A unit that does not match the order item returns `REVIEW_UNIT_MISMATCH`. An order that is not closed returns `ORDER_NOT_REVIEWABLE`.

`GET /account/reviews` — CLIENT. The caller’s TOOL reviews, newest first.

`GET /units/:unitId/reviews` — public. Available only for a unit that is also publicly listed: approved, operationally active, shipment received, and an active variant, product, and category. Otherwise the response is 404 `UNIT_NOT_FOUND`.

```json
{
  "data": {
    "averageRating": "4.50",
    "reviewCount": 2,
    "items": [
      {
        "id": "uuid",
        "orderId": "uuid",
        "orderItemId": "uuid",
        "unitId": "uuid",
        "rating": 5,
        "comment": null,
        "createdAt": "2026-01-03T00:00:00.000Z"
      }
    ],
    "nextCursor": null
  }
}
```

The public payload does not include the reviewer’s id. Owner reviews are not written or returned.

## Notifications

`GET /notifications` — CLIENT, EMPLOYEE, ADMIN, or SUPER_ADMIN. Only the authenticated user’s rows. The page also includes `unreadCount`.

`PATCH /notifications/:notificationId/read` — mark one owned notification read. Another user’s id returns 404 `NOTIFICATION_NOT_FOUND`.

`PATCH /notifications/read-all` — mark every unread notification for the caller as read. Response: `{ "data": { "updated": true } }`.

A notification looks like:

```json
{
  "id": "uuid",
  "userId": "uuid",
  "title": "Order confirmed",
  "body": "Your rental order was created.",
  "notificationType": "ORDER_CREATED",
  "referenceType": "order",
  "referenceId": "uuid",
  "isRead": false,
  "readAt": null,
  "createdAt": "2026-01-02T00:00:00.000Z"
}
```

`notificationType` is one of `ORDER_CREATED`, `PAYMENT_CONFIRMED`, `ORDER_ASSIGNED`, `ORDER_DISPATCHED`, `ORDER_HANDED_OVER`, `RETURN_ASSIGNED`, `RETURN_PICKED_UP`, `ORDER_CLOSED`, `INSURANCE_SETTLED`, `PAYOUT_APPROVED`, `PAYOUT_CONFIRMED`, `TECHNICIAN_ASSIGNED`, `TECHNICIAN_COMPLETED`. `referenceType` is `order`, `payment`, or `payout`. Messages do not include amounts, phone numbers, or addresses.

## FCM Web tokens

The backend stores tokens and sends web push through the FCM HTTP v1 API. Android and iOS are out of scope. Push is optional: if the server has no Firebase credentials, in-app notifications still work.

`POST /notifications/device-tokens` and `DELETE /notifications/device-tokens` use the same body:

```json
{ "token": "fcm web token, 20 to 512 characters" }
```

Register after the browser grants notification permission and the Firebase Web SDK returns a token. Call delete on logout or when the token is refreshed and the old value should be dropped. The same token is moved to the current user if it was previously registered to someone else. A delete for a token the caller does not own returns 404 `DEVICE_TOKEN_NOT_FOUND`.

Backend environment names, left blank when push is disabled:

```text
FIREBASE_PROJECT_ID=
FIREBASE_CLIENT_EMAIL=
FIREBASE_PRIVATE_KEY=
```

`FIREBASE_PRIVATE_KEY` is the service-account private key. Newlines may be escaped as `\n`. Do not put the service account in frontend code.

React responsibilities, without a backend implementation of the UI:

- Use the Firebase Web SDK and the project’s web config, including the Web Push certificate key.
- Ask for `Notification.requestPermission()` in response to a user action.
- Call `getToken` and POST the result to `/notifications/device-tokens`.
- Handle foreground messages in the page and background messages in a service worker with `onBackgroundMessage`.
- The push data payload contains `notificationType` and `referenceId`. The visible title and body match the in-app notification.

A failed or unconfigured push does not cancel the business action and does not remove the saved in-app notification. Invalid or expired tokens are removed by the backend.

## Admin statistics

`GET /admin/statistics` — ADMIN or SUPER_ADMIN.

```json
{
  "data": {
    "currency": "SYP",
    "totalUsers": 4,
    "publicUnits": 2,
    "totalOrders": 4,
    "ordersByStatus": [{ "status": "CLOSED", "count": 3 }],
    "rentalRevenue": "300.00",
    "platformCommission": "45.00",
    "mostRentedUnits": [{ "unitId": "uuid", "title": "Drill", "rentalCount": 3 }],
    "averageUnitRating": "4.50",
    "unitReviewCount": 2
  }
}
```

`publicUnits` uses the same visibility rules as the public unit catalog. `rentalRevenue` is the sum of `orders.rental_total`. `platformCommission` is the sum of `order_items.platform_commission`. Cancelled orders are excluded from both money totals and from the most-rented list. `totalOrders` and `ordersByStatus` include every status. `averageUnitRating` is null when there are no TOOL reviews. Money values are decimal strings in SYP.

## Recent activity

`GET /admin/activity` — ADMIN or SUPER_ADMIN. Newest first.

```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "actorId": "uuid",
        "action": "ORDER_CREATED",
        "entityType": "order",
        "entityId": "uuid",
        "createdAt": "2026-01-02T00:00:00.000Z"
      }
    ],
    "nextCursor": null
  }
}
```

`actorId` can be null only when the user row was removed. Actions are `ORDER_CREATED`, `PAYMENT_CONFIRMED`, `ORDER_ASSIGNED`, `ORDER_DISPATCHED`, `ORDER_HANDED_OVER`, `RETURN_ASSIGNED`, `RETURN_PICKED_UP`, `ORDER_CLOSED`, `INSURANCE_SETTLED`, `PAYOUT_APPROVED`, `PAYOUT_CONFIRMED`, `TECHNICIAN_ASSIGNED`, `TECHNICIAN_COMPLETED`, `PUBLICATION_APPROVED`, `PUBLICATION_REJECTED`, and `REVIEW_CREATED`. Entity types are `order`, `payment`, `payout`, `publication_request`, and `review`. The log records successful actions only.
