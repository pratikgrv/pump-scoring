# API Routes Documentation

This document describes all API routes exposed by the Next.js web application.

---

## 1. Predictions Ingest Route

Used by the Python `state_manager` service to push scored predictions to the database.

* **URL:** `/api/predictions/ingest`
* **Method:** `POST`
* **Headers:**
  - `x-ingest-secret`: Shared authentication secret
* **Payload Format:** JSON
* **Request Body:**
  ```json
  {
    "mint": "AbCd...pump",
    "name": "My Token",
    "symbol": "MTK",
    "trigger": "time_5m",
    "score": 0.824,
    "label": "watch",
    "mcap_sol": 47.3,
    "mcap_usd": 7095.0,
    "sol_price_usd": 150.0,
    "elapsed_seconds": 300,
    "graduated": false,
    "features": {
      "elapsed_seconds": 300,
      "init_mcap_sol": 30.0,
      "current_mcap_sol": 47.3,
      "virtual_sol_in_pool": 34.2,
      "init_creator_buy_pct": 0.02,
      ...
    }
  }
  ```
* **Response Codes:**
  - `200 OK`: Upsert successful
  - `401 Unauthorized`: Invalid/missing ingest secret
  - `400 Bad Request`: Invalid JSON payload
  - `422 Unprocessable Entity`: Missing required fields (`mint`, `trigger`, `score`)
  - `505 Database Error`: DB transaction failed

---

## 2. Get Predictions by Tab

Used by the explore dashboard to fetch predictions filtered by categories (milestones, trending, graduated).

* **URL:** `/api/predictions`
* **Method:** `GET`
* **Query Parameters:**
  - `tab` (optional): `time_1m` | `time_5m` | `time_15m` | `sol_50` | `sol_100` | `sol_250` | `trending` | `graduated` (defaults to `time_15m`)
  - `limit` (optional): Max records to return (defaults to `50`, capped at `100`)
* **Response Format:** JSON list of predictions sorted by newest update (or score descending for `trending`).

---

## 3. Get Snapshot History for Token

Used by the token detail page to display chronological scores, timeline segments, and feature breakdowns.

* **URL:** `/api/predictions/[mint]`
* **Method:** `GET`
* **Path Parameter:**
  - `mint`: Token mint address
* **Response Format:** JSON list of all snapshots matching the mint address, sorted chronologically by `updatedAt` ascending.

---

## 4. Candles Proxy Route

Proxies requests to Pump.fun swap API to bypass CORS limitations when rendering the price chart in the frontend.

* **URL:** `/api/candles`
* **Method:** `GET`
* **Query Parameters:**
  - `tokenAddress` (required): Token mint address
  - `interval` (optional): Time duration per candle (`1m`, `5m`, `15m`, `1h`, `4h`, `1d`, defaults to `15m`)
  - `limit` (optional): Max candles to fetch (defaults to `100`)
  - `createdTs` (optional): Starting timestamp in milliseconds (defaults to 7 days ago)
* **Response Format:** JSON list of candlestick records.
