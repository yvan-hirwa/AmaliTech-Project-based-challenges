# FinSafe Idempotency Gateway (The "Pay-Once" Protocol)

A production-grade, fault-tolerant idempotency middleware and payment processing API for **FinSafe Transactions Ltd.**, designed to eliminate double charging caused by client retries, network timeouts, and concurrent race conditions.

---

## Video Walkthrough

Watch the project architecture walkthrough, engineering decisions, and live terminal demo:
**[Watch Video Walkthrough on VEED](https://www.veed.io/view/0e191ccc-d3c5-4c60-bd90-25f527ce82c5?source=Dashboard&panel=share)**

---

## 1. Architecture Flowchart

The following logic flow illustrates how incoming requests are processed, evaluated, cached, and synchronized.

```mermaid
flowchart TD
    Start([Incoming Request: POST /process-payment]) --> CheckHeader{"Has Idempotency-Key Header?"}
    
    CheckHeader -- No --> ErrHeader["Return 400 Bad Request<br/>Missing Idempotency-Key header"]
    
    CheckHeader -- Yes --> Hash["Compute SHA-256 Hash<br/>of Request Body"]
    Hash --> CheckStore{"Does Key Exist in Store?"}
    
    CheckStore -- No: First Time --> SetInFlight["Mark Key as IN_FLIGHT<br/>Store Key and Body Hash"]
    SetInFlight --> ProcessPayment["Process Payment<br/>Simulated 2-second delay"]
    ProcessPayment --> SaveCompleted["Save Response in Store<br/>Mark Key as COMPLETED<br/>Notify waiting requests"]
    SaveCompleted --> RespSuccess["Return 201 Created<br/>Fresh Response: Charged 100 GHS"]

    CheckStore -- Yes: Key Exists --> CheckHash{"Does Body Hash<br/>Match Stored Hash?"}
    
    CheckHash -- No: Different Body --> Err422["Return 422 Unprocessable Entity<br/>Idempotency key already used for a different request body."]
    
    CheckHash -- Yes: Same Body --> CheckStatus{"Is Status COMPLETED?"}
    
    CheckStatus -- Yes --> ReturnCache["Fetch Saved Response<br/>Add Header: X-Cache-Hit: true"]
    ReturnCache --> RespCached["Return 201 Created<br/>Replayed without re-processing"]
    
    CheckStatus -- No: Still IN_FLIGHT --> Wait["Pause and Wait for Request 1<br/>Listen to completion event"]
    Wait --> ReturnCache

    classDef startEnd fill:#1e293b,stroke:#0f172a,color:#ffffff,stroke-width:2px;
    classDef decision fill:#f8fafc,stroke:#3b82f6,color:#0f172a,stroke-width:2px;
    classDef process fill:#f1f5f9,stroke:#64748b,color:#0f172a,stroke-width:1px;
    classDef success fill:#ecfdf5,stroke:#10b981,color:#065f46,stroke-width:2px;
    classDef error fill:#fef2f2,stroke:#ef4444,color:#991b1b,stroke-width:2px;
    classDef wait fill:#fffbeb,stroke:#f59e0b,color:#92400e,stroke-width:2px;

    class Start startEnd;
    class CheckHeader,CheckStore,CheckHash,CheckStatus decision;
    class Hash,SetInFlight,ProcessPayment,SaveCompleted,ReturnCache process;
    class RespSuccess,RespCached success;
    class ErrHeader,Err422 error;
    class Wait wait;
```

---

## 2. Setup & Execution Instructions

### Prerequisites
* **Node.js**: v18.x or higher (v24.x recommended)
* **npm**: v9.x or higher

### Installation
Clone your repository and navigate to the project directory:
```bash
cd backend/Idempotency-gateway
npm install
```

### Running the Server
Start the production/preview server:
```bash
npm start
```
The server will start immediately on `http://localhost:3000`.

To run in development mode with live reload:
```bash
npm run dev
```

### Running the Test Suite
Run the automated test suite covering all User Stories, edge cases, concurrent requests, and TTL expiration:
```bash
npm test
```

### Building the Project
Compile TypeScript into standard JavaScript:
```bash
npm run build
```

---

## 3. API Documentation

### Base URL
`http://localhost:3000`

### Endpoints

#### 1. Process Payment
* **Method**: `POST`
* **Path**: `/process-payment`
* **Headers**:
  * `Content-Type: application/json`
  * `Idempotency-Key: <unique-string>` *(Required)*

##### Request Body
```json
{
  "amount": 100,
  "currency": "GHS",
  "description": "Payment for Order #1234"
}
```

##### Successful Response (`201 Created`)
* **Headers**:
  * `X-Cache-Hit`: `false` (on first execution) or `true` (on duplicate replays)
  * `X-Idempotency-Key-Expires-At`: ISO-8601 timestamp of key expiration
* **Body**:
```json
{
  "success": true,
  "status": "Charged 100 GHS",
  "transactionId": "txn_6a8e8749bc33604f",
  "amount": 100,
  "currency": "GHS",
  "processedAt": "2026-11-26T01:30:00.000Z"
}
```

##### Error Responses

| Status Code | Reason | Example Response Body |
| :--- | :--- | :--- |
| `400 Bad Request` | Missing `Idempotency-Key` header | `{"error": "Missing Idempotency-Key header."}` |
| `400 Bad Request` | Invalid amount or invalid 3-letter currency | `{"error": "Invalid payment amount. Amount must be a positive number."}` |
| `422 Unprocessable Entity` | Existing key reused with a different request payload | `{"error": "Idempotency key already used for a different request body."}` |

#### 2. Health Check
* **Method**: `GET`
* **Path**: `/health`
* **Response (`200 OK`)**:
```json
{
  "status": "ok",
  "timestamp": "2026-11-26T01:30:00.000Z"
}
```

---

### Example `curl` Scenarios

#### Scenario A: First Request (Happy Path)
```bash
curl -i -X POST http://localhost:3000/process-payment \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: pay-key-001" \
  -d '{"amount": 100, "currency": "GHS"}'
```
*Note: Takes 2 seconds to simulate bank processing. Returns `201 Created` with `X-Cache-Hit: false`.*

#### Scenario B: Duplicate Request (Safe Retry)
```bash
curl -i -X POST http://localhost:3000/process-payment \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: pay-key-001" \
  -d '{"amount": 100, "currency": "GHS"}'
```
*Note: Returns instantly without delay. Returns `201 Created` with header `X-Cache-Hit: true` and the exact same transaction ID.*

#### Scenario C: Fraud / Error Check (Same Key, Different Amount)
```bash
curl -i -X POST http://localhost:3000/process-payment \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: pay-key-001" \
  -d '{"amount": 500, "currency": "GHS"}'
```
*Note: Returns `422 Unprocessable Entity` with message `"Idempotency key already used for a different request body."`.*

---

## 4. Design Decisions

### 1. Zero-Dependency In-Memory Storage Abstraction
* To ensure evaluation without requiring external infrastructure (such as a local Redis daemon), the system implements an `IdempotencyStore` interface backed by `InMemoryIdempotencyStore`.
* The storage contract is decoupled from the middleware, allowing seamless swapping to a Redis or PostgreSQL backend in distributed production environments.

### 2. State Machine: `IN_FLIGHT` vs `COMPLETED`
* **`IN_FLIGHT`**: Marked atomically when the first request acquires the lock. Prevents subsequent parallel requests from initiating concurrent payment execution.
* **`COMPLETED`**: Transitioned once payment processing succeeds, caching the response payload, status code, and headers for subsequent replays.

### 3. Non-Blocking Event-Driven Concurrency (Bonus Requirement)
* If a duplicate request arrives while the initial transaction is still `IN_FLIGHT`, the gateway does not reject it with `409 Conflict`.
* Instead, it subscribes to an internal `EventEmitter` scoped to `completed:<key>`. When the primary request finishes, all waiting requests resolve simultaneously with the saved response and `X-Cache-Hit: true`.

### 4. Canonical JSON Request Fingerprinting
* Raw JSON string comparisons fail if JSON keys are reordered (e.g., `{"a":1,"b":2}` vs `{"b":2,"a":1}`).
* Our hasher canonicalizes JSON keys recursively before generating a SHA-256 hash. This guarantees deterministic payload matching and tamper detection.

---

## 5. The Developer's Choice: TTL Expiration with Auto-Pruning

### Feature Implemented
**Time-To-Live (TTL) Key Lifecycle with Automated Garbage Collection & Expiration Headers.**

### Business & Engineering Rationale
In real-world FinTech architectures (such as Stripe, Adyen, and Square):
1. **Memory Management**: Storing idempotency keys indefinitely causes unbounded memory growth, eventually leading to process crashes or exhausted database storage.
2. **Business Semantics**: Network timeouts occur within seconds. An e-commerce merchant retrying a transaction after 24 hours is not recovering from a network glitch—they are processing a new business event.
3. **Transparent Client Feedback**: Every response includes the `X-Idempotency-Key-Expires-At` header, informing the client system when the idempotency window for that key closes.
4. **Auto-Pruning Engine**: An unref'd background sweep worker continuously cleans up expired keys without blocking the Node.js event loop or preventing graceful server termination.

---

## 6. Pre-Submission Checklist Verification

- [x] **Public Access**: Repository accessible for evaluation.
- [x] **Clean Code**: Excluded `node_modules`, `.env`, and build artifacts from Git.
- [x] **Run Check**: `npm start` launches immediately on port 3000 without crashes.
- [x] **Architecture Diagram**: Clean, emoji-free flowchart included in README.
- [x] **README Swap**: Original problem brief replaced with comprehensive documentation.
- [x] **API Docs**: Detailed endpoint specifications and copy-pasteable `curl` scenarios provided.
- [x] **Git Hygiene**: Clean, descriptive micro-commit history demonstrating incremental development.
