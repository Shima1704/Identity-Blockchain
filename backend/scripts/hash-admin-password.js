// In ra mã băm bcrypt cho ADMIN_PASSWORD_HASH. Cách dùng: npm run admin:hash -- "mật khẩu mạnh của bạn"
const bcrypt = require('bcrypt');

const password = process.argv[2];
if (!password || password.length < 12) {
  console.error('Usage: npm run admin:hash -- "<password of at least 12 characters>"');
  process.exit(1);
}
bcrypt.hash(password, 12).then(hash => {
  console.log(`ADMIN_PASSWORD_HASH=${hash}`);
  console.log('Note: in a .env file loaded by docker compose, escape each $ as $$.');
});
