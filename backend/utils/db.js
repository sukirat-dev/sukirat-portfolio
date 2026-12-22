const mongoose = require("mongoose");

let dbConnectionPromise = null;

async function ensureDatabaseConnected() {
  if (mongoose.connection.readyState === 1) {
    return true;
  }

  const mongoUri = (process.env.MONGODB_URI || "").trim();
  if (!mongoUri) {
    return false;
  }

  if (!dbConnectionPromise) {
    dbConnectionPromise = mongoose
      .connect(mongoUri, {
        serverSelectionTimeoutMS: 5000,
      })
      .then(() => true)
      .catch((err) => {
        console.error("MongoDB connection failed:", err.message);
        dbConnectionPromise = null;
        return false;
      });
  }

  return dbConnectionPromise;
}

module.exports = { ensureDatabaseConnected };

