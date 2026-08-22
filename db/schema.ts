import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const snapshots = sqliteTable("snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  snapshotAt: text("snapshot_at").notNull(),
  previousSnapshotAt: text("previous_snapshot_at"),
  trigger: text("trigger").notNull().default("seed"),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull(),
});
