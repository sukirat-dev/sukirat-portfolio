const readline = require("readline");
const bcrypt = require("bcryptjs");

const BCRYPT_ROUNDS = 12;

function readHiddenPassword(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    const originalWrite = rl._writeToOutput;
    rl._writeToOutput = function writeMasked(str) {
      if (rl.stdoutMuted) {
        if (str === "\r\n" || str === "\n") {
          originalWrite.call(rl, "\n");
        }
        return;
      }
      originalWrite.call(rl, str);
    };

    rl.stdoutMuted = false;
    rl.question(promptText, (answer) => {
      rl.close();
      resolve(answer);
    });
    rl.stdoutMuted = true;
  });
}

async function main() {
  let password = process.argv[2] || "";
  if (!password) {
    password = await readHiddenPassword("Enter admin password to hash: ");
  }

  if (!password || password.length < 10) {
    console.error("Error: Password must be at least 10 characters long.");
    process.exit(1);
  }

  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  console.log("\nGenerated ADMIN_PASSWORD_HASH:\n");
  console.log(hash);
  console.log("\nAdd this to your .env and Vercel Environment Variables as ADMIN_PASSWORD_HASH.");
}

main().catch((err) => {
  console.error("Failed to hash password:", err.message);
  process.exit(1);
});

