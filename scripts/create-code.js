#!/usr/bin/env node
/**
 * Tạo nhanh một mã mời từ dòng lệnh:
 *   npm run admin:code -- --label "Nhà bác Hai" --uses 4 --days 30 --code GIADINH
 */
import 'dotenv/config';
import { createAccessCode, listAccessCodes } from '../server/db.js';

const args = process.argv.slice(2);
const get = (flag, fallback = null) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

if (args.includes('--list')) {
  const rows = listAccessCodes();
  if (!rows.length) console.log('Chưa có mã mời nào.');
  for (const r of rows) {
    console.log(
      `${r.code}  ${r.active ? 'bật ' : 'khoá'}  dùng ${r.uses}${r.max_uses ? `/${r.max_uses}` : ''}  ${r.label || ''}`,
    );
  }
  process.exit(0);
}

const days = Number(get('--days', 0)) || 0;
const code = createAccessCode({
  label: get('--label', ''),
  maxUses: Number(get('--uses', 0)) || 0,
  expiresAt: days > 0 ? Date.now() + days * 86400000 : null,
  code: get('--code') || undefined,
});

const base = process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`;
console.log(`\nĐã tạo mã mời: ${code.code}`);
console.log(`Link gửi người thân: ${base}/join/${code.code}`);
console.log(
  `Giới hạn: ${code.max_uses || 'không giới hạn'} lượt · Hết hạn: ${
    code.expires_at ? new Date(code.expires_at).toLocaleString('vi-VN') : 'không'
  }\n`,
);
