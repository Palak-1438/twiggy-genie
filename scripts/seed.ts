import { getDb, closeDb } from "../src/lib/db";
import { seedDatabase } from "../src/lib/seed";

const force = process.argv.includes("--force");
const db = getDb();
const result = seedDatabase(db, { force });
console.log("Twiggy Genie SQLite seeded:", result);
closeDb();
