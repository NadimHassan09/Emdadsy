# Client orders API: why orders are refused (2026-12-18, D-148)

Endpoint: `POST /api/v1/oms/orders` (API key + secret, scope `oms`).
Every refusal returns HTTP 4xx with this shape:

```json
{ "success": false,
  "error": { "code": "VALIDATION_ERROR", "message": "…", "fields": { "recipientPhone": "…" }, "requestId": "…" } }
```

## 1. What happened on 18 Dec 2026

- **Client:** Mohammed Plaza. Its PHP integration (user agent GuzzleHttp) uses API key `94668078-…`.
- **Refused call:** one call at 10:07 UTC, `POST /api/v1/oms/orders` → **400 VALIDATION_ERROR "Order payload is invalid."**. No order was created on 18 Dec.
- **Logs:** production logs held only that headline. The field and the request body were not logged.
- **How the reason was found:**
  - The response body was **166 bytes** (nginx; gzip is off for JSON).
  - Of all the refusal messages, only one gives exactly 166 bytes: `fields.recipientPhone` = "Please enter a valid phone number for Syria."
  - The checks before it passed:
    - externalOrderId was valid and new (the database lookup ran);
    - the ship date, the name and the country code were fine.
- **So:** **the recipient phone did not pass the Syrian phone check.**
- **Is the refusal correct?** Yes, by today's rules. The check accepts:
  - `944123456`, `0944123456`, `963944123456`, `00963944123456`, `9630944123456`;
  - Arabic-Indic digits.

  It refuses:
  - a missing or extra digit;
  - two numbers in one field;
  - a foreign number sent with `countryCode` 963;
  - prefixes 091/092/097. 091/092 are Wafa Telecom's range in the ITU plan; the phone library does not accept them.

  Nothing was logged about which of these it was.
- **It is not new.** The same 166-byte refusal hit this client on 4, 5, 6 (×2), 9 and 11 Dec, and again on 18 Dec: 7 times in 14 days.
  - Their other refusals, on 13 Dec (5 calls, 456–504 bytes), were the old "product not measured" rule. That was fixed on 13 Dec.
  - Their 799 other calls in the same period were accepted.
- **Another API client** had 33 refusals on 10–11 Dec.
  - That client is the Google Apps Script one (user agent Mozilla).
  - 18 of the 33 are 164 bytes: "requiredShipDate cannot be before today".
- **A recent release did not cause it.** These files are identical in production (d7776da), in the release before it (3ad5ced) and on develop:
  - the API code (`external-api/`);
  - the phone check (`recipient-contact.ts`, `oms-client-import.validation.ts`);
  - `main.ts` and the error filter.

  Develop would refuse the same request with the same message.
  - D-142 (COD 0), D-145, D-146 (#151/#152) and #147 do not touch this path. The API always computes the COD from the lines.
  - The measurement change (13 Dec) made the API *more* accepting.

## 2. Every reason the API refuses an order

Likelihood is based on production nginx and backend logs from 4–18 Dec 2026 (845 POSTs, 45 refused).

### Before validation

| # | Reason | HTTP | Code | Message the client gets now (after D-148) | Likelihood |
|---|---|---|---|---|---|
| 1 | No key/secret sent | 401 | UNAUTHORIZED | Provide X-API-Key and X-API-Secret (or Authorization: Bearer <API_KEY>:<API_SECRET>). | Low (setup only) |
| 2 | Wrong key or secret, or the secret was regenerated | 401 | UNAUTHORIZED | Invalid API credentials. | Low (setup / after regenerate) |
| 3 | 20 wrong secrets in 15 min from one IP | 429 | TOO_MANY_REQUESTS | Too many invalid API credential attempts. Try again later. | Very low |
| 4 | Key revoked / disabled | 403 | FORBIDDEN | This API key has been revoked. / This API key is disabled. | Low |
| 5 | Key scope is not `oms` | 403 | FORBIDDEN | This API key is scoped to X and cannot call oms endpoints. | Low (setup) |
| 6 | Company suspended / not active | 403 | COMPANY_SUSPENDED / FORBIDDEN | This account is suspended and read only… / Company is not active for API access. | Low |
| 7 | No active client user owns the key | 403 | FORBIDDEN | No active client user is available to own API-created orders. | Very low |
| 8 | Over 60 orders per minute | 429 | TOO_MANY_REQUESTS | (throttler) | Very low |

### Format checks (step 1: all bad fields listed together)

| # | Reason | HTTP | Code | Message the client gets now (after D-148) | Likelihood |
|---|---|---|---|---|---|
| 9 | Missing field, or an unknown extra field | 400 | VALIDATION_ERROR | e.g. "property extra should not exist; address.Governorate is required." + `fields` per path (`address.governorate`, `lines[0].sku`) | Medium (new integrations) |
| 10 | `recipientPhone` has `+`, spaces or symbols | 400 | VALIDATION_ERROR | recipientPhone must be English digits only (no +, spaces, letters, or symbols). | Medium |
| 11 | `countryCode` not digits (e.g. `+963`, `SY`) | 400 | VALIDATION_ERROR | countryCode must be English digits only (example: 963)… | Low |
| 12 | `externalOrderId` with characters other than A–Z, 0–9, `-` | 400 | VALIDATION_ERROR | externalOrderId may only contain English letters, English digits (0-9), and hyphen (-). | Low |
| 13 | `recipientName` with digits, symbols or emoji | 400 | VALIDATION_ERROR | Name can only contain Arabic or English letters and spaces. (`fields.recipientName`) | Medium |
| 14 | `paymentMethod` not COD/Prepaid/Credit | 400 | VALIDATION_ERROR | paymentMethod must be exactly one of: COD, Prepaid, or Credit. | Low |
| 15 | Quantity ≤ 0, or a unitPrice with decimals or negative | 400 | VALIDATION_ERROR | Quantity must be a positive number. / Unit price must be a whole number (no decimals). | Medium |

### Business checks (step 2: all problems listed together)

| # | Reason | HTTP | Code | Message the client gets now (after D-148) | Likelihood |
|---|---|---|---|---|---|
| 16 | **Recipient phone not valid for the country** | 400 | VALIDATION_ERROR | **recipientPhone is not a valid Syrian mobile number: it has 8 digits after 963 and the leading 0, but a Syrian mobile number has exactly 9 … Example: recipientPhone "944123456" … with countryCode "963".** Other cases explained: wrong prefix (names it), two numbers joined, a foreign 10-digit number sent with 963, another country. | **High (Plaza's 7 refusals)** |
| 17 | `requiredShipDate` before today, or not a date | 400 | VALIDATION_ERROR | requiredShipDate cannot be before today (the server's date today is YYYY-MM-DD). Send today's date or a later one. | **High (18 refusals for the Apps Script client)** |
| 18 | Address not in the Syria list (governorate / city / neighborhood) | 400 | VALIDATION_ERROR | Delivery address is invalid. … Unknown city/area "…" for … Did you mean: …? (`fields.governorate/city/neighborhood`) | Medium |
| 19 | Neighborhood empty | 400 | VALIDATION_ERROR | Order payload is incomplete. … address.neighborhood: Neighborhood is required. | Low |
| 20 | SKU not found for this company | 400 | VALIDATION_ERROR | sku: Unknown SKU(s): X. Use the SKU exactly as it appears on the product in the Client Portal (Products page). | Medium |
| 21 | Same SKU on two lines | 400 | VALIDATION_ERROR | Duplicate SKU "X" in the same order (line 2). Each product can only appear once… | Low |
| 22 | Product suspended / archived | 400 | BAD_REQUEST | This product is suspended (archived) and cannot be used on inbound or outbound orders. (does not name the SKU yet) | Low |
| 23 | A fraction for a product counted in units | 400 | BAD_REQUEST | Requested quantity must be a whole number (decimals are not allowed) for UOM "…". | Low |
| 24 | Billing plan missing / cycle expired | 403 | BILLING_PLAN_REQUIRED / BILLING_CYCLE_EXPIRED | An active billing plan is required… / The billing cycle has expired… | Low |
| 25 | Product without measurements | — | — | **Not a refusal any more** (13 Dec): accepted, measured by staff before approval. | — |
| 26 | Repeated `externalOrderId` | 200 | — | **Not a refusal**: returns the existing order with `idempotentReplay: true`. | — |

Stock is **not** checked when an order is created; it is checked at admin approval.
A COD of 0 cannot happen through the API (D-142): the COD comes from the lines.
Shipping payer and currency are not API fields: the currency is always USD.

## 3. What D-148 changed

- **The reason is in the message.** The headline stays the same ("Order payload is invalid." / "Order payload is incomplete." / "Delivery address is invalid."). After it comes "N problem(s): field: what to change | …". A client that only logs `message` now sees why.
- **All problems at once.** Each of the two steps lists all of its problems in one reply:
  - step 1, the format checks (rows 9–15);
  - step 2, the business checks (rows 16–21).
- **`fields` on format errors too.** It maps each field path to its first broken rule. The `message` list is unchanged.
- **`requestId` in every API error.** It is the same id as the backend's `http_request` log line, so a client can quote it.
- **The phone explanation.** It describes the number's shape: digit count, prefix, two numbers, wrong country. It never repeats the number.
- **One `api_refusal` log line per refused API call.** It holds:
  - the company id, the API key id, the endpoint, the status, the code;
  - each field with its rule;
  - the client's `externalOrderId`.

  Quoted input, long digit runs and coordinates are masked. Names, phones, addresses and secrets are never logged. Search for it with:

  ```
  docker logs emdad-prod-backend-1 2>&1 | grep api_refusal
  ```
- **No rule was made looser.** Wafa Telecom (091/092) numbers are still refused. Whether to accept them is the owner's decision.

## 4. What to tell the client now

> Your order on 18 Dec (and earlier ones on 4–11 Dec) was refused because the **recipient's phone number
> is not a valid Syrian number**. Send `countryCode: "963"` and `recipientPhone` as English digits only, one
> number per order: 9 digits starting with 9 (`944123456`) or with the leading zero (`0944123456`). Check that the
> number has no missing or extra digit, is not two numbers joined, and is not a foreign number. After our next
> update, the error will name the exact problem and carry a `requestId`; send us that id if anything is refused.
