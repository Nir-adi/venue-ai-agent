import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync(process.env.VENUE_DB ?? "venue.db");

// טבלאות: הזמנות קיימות ולידים
db.exec(`
CREATE TABLE IF NOT EXISTS bookings (
  date TEXT NOT NULL,
  hall TEXT NOT NULL,
  PRIMARY KEY (date, hall)
);
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  event_date TEXT,
  guests INTEGER,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
`);

// נתוני דוגמה: כמה תאריכים תפוסים
const { n } = db.prepare("SELECT COUNT(*) AS n FROM bookings").get() as { n: number };
if (n === 0) {
  const ins = db.prepare("INSERT INTO bookings (date, hall) VALUES (?, ?)");
  for (const [d, h] of [
    ["2027-03-14", "main"],
    ["2027-03-18", "main"],
    ["2027-06-10", "main"],
    ["2027-06-10", "garden"],
    ["2027-07-01", "garden"],
  ]) ins.run(d, h);
}

export function checkAvailability(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Date must be YYYY-MM-DD" };

  const today = new Date().toISOString().slice(0, 10);
  if (date < today) {
    return {
      error: `Date ${date} has already passed (today is ${today}). Do NOT check a different year on your own. Tell the customer this date has passed and ask which date they mean.`,
    };
  }

  const month = Number(date.slice(5, 7));
  const gardenSeason = month >= 5 && month <= 10;
  const booked = (db.prepare("SELECT hall FROM bookings WHERE date = ?").all(date) as { hall: string }[])
    .map((r) => r.hall);
  const halls = gardenSeason ? ["main", "garden"] : ["main"];
  return {
    date,
    available_halls: halls.filter((h) => !booked.includes(h)),
    booked_halls: booked,
    garden_in_season: gardenSeason,
  };
}

export function createLead(input: { name: string; phone: string; event_date?: string; guests?: number; notes?: string }) {
  const phone = (input.phone || "").replace(/[-\s]/g, "");
  if (!input.name || !/^0\d{8,9}$/.test(phone)) {
    return { error: "Missing name or invalid Israeli phone number" };
  }
  const r = db
    .prepare("INSERT INTO leads (name, phone, event_date, guests, notes) VALUES (?, ?, ?, ?, ?)")
    .run(input.name, phone, input.event_date ?? null, input.guests ?? null, input.notes ?? null);
  return { success: true, lead_id: Number(r.lastInsertRowid) };
}

export function listLeads() {
  return db.prepare("SELECT * FROM leads ORDER BY id DESC").all();
}