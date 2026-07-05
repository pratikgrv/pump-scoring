# System Architecture & Flow Guide

This document describes how the Pump.fun Live Scoring and Prediction pipeline works internally, how each service connects, and how to run it.

---

## 1. High-Level System Architecture

The pipeline consists of three active services:
1. **State Manager (`state_manager`)**: Watches the blockchain stream, builds token states, and drives triggers.
2. **Inference Service (`inference`)**: Fast model scoring server using XGBoost.
3. **Web Application (`apps/web`)**: Live dashboard, Postgres storage, and trading chat interface.

### Connection & Data Flow Map

```mermaid
flowchart TD
    %% Define Nodes
    WS[("PumpAPI WebSocket stream://stream.pumpapi.io")]
    
    subgraph SM ["State Manager Service (Python)"]
        SM_Core["WS Event Router<br>(main.py)"]
        SM_RAM["Active Token States Map<br>(in-memory)"]
        SM_FB["Feature Builder<br>(feature_builder.py)"]
        SM_SQL[("SQLite Wallet Cache<br>(wallet_profiles.db)")]
    end
    
    subgraph IS ["Inference Service (FastAPI + XGBoost)"]
        IS_Core["FastAPI Prediction Server<br>(main.py)"]
        IS_Models["13x Model Binaries<br>(ml/models/*.json)"]
    end
    
    subgraph DB ["Next.js Web Server & DB"]
        NEXT_API["Ingest API Route<br>(/api/predictions/ingest)"]
        PG_DB[("PostgreSQL Database")]
    end
    
    subgraph Frontend ["User Interface (Next.js Explore)"]
        UI_Dash["Explore Milestones Dashboard<br>(/explore)"]
        UI_Token["Token Details / Timeline<br>(/token/mint)"]
    end

    %% Define Flows
    WS -->|1. Live JSON Events| SM_Core
    SM_Core -->|2. Mutate state| SM_RAM
    SM_RAM -->|3. Evaluate checkpoints| SM_FB
    SM_SQL -.->|4. Append wallet history| SM_FB
    SM_FB -->|5. POST feature vector| IS_Core
    IS_Core -->|6. Run inference| IS_Models
    IS_Core -->|7. Return probability score| SM_FB
    SM_FB -->|8. POST score payload| NEXT_API
    NEXT_API -->|9. Upsert record| PG_DB
    UI_Dash & UI_Token -->|10. Query current state| PG_DB
    SM_RAM -.->|11. Eviction: Flush trade metrics| SM_SQL
```

---

## 2. Internal Mechanics & State Machine

### In-Memory Token Lifecycle

Active tokens are held in RAM inside the `state_manager`'s `active_tokens` map. This prevents heavy disk lookup and enables $O(1)$ operations on live trading event streams.

```mermaid
stateDiagram-v2
    [*] --> Tracking : "action: create" event (Pump.fun pool)
    
    state Tracking {
        [*] --> PreGraduation : Token is on bonding curve
        PreGraduation --> PreGraduation : "action: buy / sell / transfer"
        PreGraduation --> Graduated : "action: migrate" event fires
        
        state Graduated {
            [*] --> Listing
            Listing --> Listing : "action: buy / sell (pump-amm pool)"
        }
    }

    Tracking --> SQLite_Flush : Eviction rule satisfied
    SQLite_Flush --> [*] : Deleted from RAM
```

### The Eviction Rules (Memory Management)
To maintain a bounded memory footprint, a token is evicted from the `state_manager` memory using the following priority checks:

```
                  ┌──────────────────────────────┐
                  │ Token Check: should_evict()? │
                  └──────────────┬───────────────┘
                                 │
                   Is age > 12 hours?
                  ┌──────────────┴───────────────┐
           YES ──►│ Evict and flush to SQLite DB │
                  └──────────────┬───────────────┘
                                 │ NO
                   Has it been inactive for > 1 hour?
                  ┌──────────────┴───────────────┐
           YES ──►│ Evict and flush to SQLite DB │
                  └──────────────┬───────────────┘
                                 │ NO
                   Is 1-hour cycle elapsed and volume < 1 SOL?
                  ┌──────────────┴───────────────┐
           YES ──►│ Evict and flush to SQLite DB │
                  └──────────────┬───────────────┘
                                 │ NO
                   Has time_1h_post or sol_post_25000 fired?
                  ┌──────────────┴───────────────┐
           YES ──►│ Evict and flush to SQLite DB │
                  └──────────────┬───────────────┘
                                 │ NO
                   Keep tracking in RAM
```

> [!CAUTION]
> **Data Leakage & Lookahead Bias Prevention:**
> The SQLite database profile for a wallet is **only** updated at the moment of token eviction. This ensures that when a token is currently being evaluated, its feature builder only reads completed historical performance for the associated wallets, preventing the model from knowing the future outcomes of current tokens.

---

## 3. Checkpoint Triggers (The Prediction Points)

Instead of continuous evaluation, the pipeline freezes a token's state and generates a prediction at discrete checkpoints. Each checkpoint uses a **specifically trained model** corresponding to that exact moment in a token's life.

### Trigger Timeline
```
Birth                                Graduation                           Terminal
──┼─────────┼─────────┼───────────┼──────┼────────────┼────────────┼─────────┼──► Time
 1m        5m        15m       sol_50  migration  sol_post_500  sol_post_1k  time_1h_post
```

* **Pre-Graduation Triggers**: `time_1m`, `time_5m`, `time_15m`, and `sol_50` to `sol_400`.
* **Graduation Trigger**: `migration` (Fires immediately upon receipt of a `migrate` event).
* **Post-Graduation Triggers**: `sol_post_500` to `sol_post_25000`, and `time_1h_post`.

---

## 4. Re-training Pipeline Flow

The training cycle links the offline data extraction back to the live prediction server:

```mermaid
flowchart LR
    Arch[("Archived SOL Event Logs<br>(D:/replay/*.jsonl)")]
    Ext["Offline Extractor<br>(packages/extractor)"]
    Snap[("snapshots_dataset.jsonl")]
    Colab["Google Colab<br>(train_all_triggers.ipynb)"]
    Binaries["Model Files<br>(ml/models/*.json)"]
    Inf["Inference Service"]

    Arch --> Ext
    Ext -->|Extract snapshots| Snap
    Snap -->|Upload to Drive| Colab
    Colab -->|Train 13x XGBoost models| Binaries
    Binaries -->|Load into memory| Inf
```

---

## 5. Execution Order (How to Run the System)

To run the live pipeline locally, spin up the components in the following order:

### Step 1: Start Databases
```bash
# Spin up PostgreSQL and Redis
docker-compose up postgres redis -d
```

### Step 2: Initialize Web Database & Start Dashboard
```bash
cd apps/web
pnpm install
pnpm exec drizzle-kit push   # Create schema tables
pnpm dev                     # Starts on http://localhost:3000
```

### Step 3: Run Inference Server
```bash
cd services/inference
pip install -r requirements.txt
python main.py               # Starts on http://localhost:8001
```

### Step 4: Run State Manager
```bash
cd services/state_manager
pip install -r requirements.txt
python main.py               # Starts listening to PumpAPI WebSocket
```
