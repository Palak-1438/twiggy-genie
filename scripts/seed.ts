import { getDb, closeDb } from "../src/lib/db";
import { seedDatabase } from "../src/lib/seed";

const db = getDb();
const result = seedDatabase(db, { force: true });
console.log("Twiggy Genie SQLite seeded:", result);
closeDb();
