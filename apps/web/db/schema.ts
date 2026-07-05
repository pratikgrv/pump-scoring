import { relations } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  boolean,
  index,
  jsonb,
  integer,
  real,
  unique,
} from "drizzle-orm/pg-core";
import type { UIMessage } from "ai";

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  isAnonymous: boolean("is_anonymous").default(false),
  role: text("role").default("guest").notNull(),
  messageCount: integer("message_count").default(0).notNull(),
  lastMessageAt: timestamp("last_message_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_userId_idx").on(table.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("account_userId_idx").on(table.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const chat = pgTable(
  "chat",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    messages: jsonb("messages").notNull().$type<UIMessage[]>(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("chat_userId_idx").on(table.userId)],
);

// ─── Token Predictions ────────────────────────────────────────────────────────
// One row per (mint, trigger). Python state_manager upserts here via
// POST /api/predictions/ingest after every snapshot trigger fires.

export const prediction = pgTable(
  "prediction",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => `${Date.now()}-${Math.random().toString(36).slice(2)}`),

    // Token identity
    mint:   text("mint").notNull(),
    name:   text("name").notNull().default(""),
    symbol: text("symbol").notNull().default(""),

    // What triggered this snapshot
    trigger: text("trigger").notNull(), // 'time_1m' | 'time_5m' | 'time_15m' | 'sol_50' | ...

    // Model output
    score:  real("score").notNull(),    // 0.0 – 1.0
    label:  text("label").notNull(),    // 'strong_buy' | 'watch' | 'avoid'

    // Market state at snapshot moment
    mcapSol:       real("mcap_sol"),
    mcapUsd:       real("mcap_usd"),
    solPriceUsd:   real("sol_price_usd"),
    elapsedSeconds: real("elapsed_seconds"),
    graduated:     boolean("graduated").default(false),

    // Raw features (stored for retraining)
    features: jsonb("features").$type<Record<string, number>>(),

    // Future: sentiment enrichment
    sentimentScore:   real("sentiment_score"),
    socialMentions:   integer("social_mentions"),

    // Timestamps
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    // Unique: one prediction per (mint, trigger) — upsert on conflict
    unique("prediction_mint_trigger_unique").on(table.mint, table.trigger),

    // Fast queries for explore page tabs
    index("prediction_trigger_score_idx").on(table.trigger, table.score),
    index("prediction_created_at_idx").on(table.createdAt),
    index("prediction_mint_idx").on(table.mint),
  ],
);

// ─── Relations ────────────────────────────────────────────────────────────────

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
  chats: many(chat),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, { fields: [account.userId], references: [user.id] }),
}));

export const chatRelations = relations(chat, ({ one }) => ({
  user: one(user, { fields: [chat.userId], references: [user.id] }),
}));
