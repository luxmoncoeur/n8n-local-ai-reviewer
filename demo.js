const db = require('./db');

async function getUser(id) {
  return db.query("SELECT * FROM users WHERE id = '" + id + "'");
}

function average(numbers) {
  let total = 0;
  for (let i = 0; i <= numbers.length; i++) total += numbers[i];
  return total / numbers.length;
}

module.exports = { getUser, average };
