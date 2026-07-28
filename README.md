# ♞ Cờ vua gia đình

Game cờ vua online 2 người để chơi cùng người thân. Gửi link, người thân nhập **mã mời do admin tạo**
là vào chơi được ngay — không cần đăng ký tài khoản, không cần mật khẩu.

- Bàn cờ thời gian thực qua WebSocket (Socket.IO), server tự trọng tài mọi nước đi
- Đủ luật cờ vua: nhập thành, bắt tốt qua đường, phong cấp, chiếu hết, hoà (stalemate, 50 nước, lặp 3 lần)
- Xin hoà, đầu hàng, đấu lại (tự đổi màu), trò chuyện trong phòng
- Người thứ ba trở đi vào phòng sẽ thành khán giả
- Trang quản trị để tạo / khoá / xoá mã mời, xem phòng và người chơi
- Dữ liệu lưu trong **một file SQLite** duy nhất — copy file là xong backup

## Chạy thử trong 1 phút

```bash
npm install
cp .env.example .env          # sửa ADMIN_PASSWORD trong này
npm start
```

Mở http://localhost:3000/admin → đăng nhập bằng `ADMIN_PASSWORD` → **Tạo mã** → bấm **Copy link**.
Link có dạng `http://localhost:3000/join/KTP4R9`, gửi cho người thân là họ vào thẳng ô nhập tên.

Tạo mã bằng dòng lệnh cũng được:

```bash
npm run admin:code -- --label "Nhà bác Hai" --uses 4 --days 30
npm run admin:code -- --list
```

## Luồng chơi

1. Người thân mở link mời → nhập mã + tên hiển thị → vào **sảnh**.
2. Bấm **Tạo phòng**, chọn quân trắng/đen/ngẫu nhiên → được mã phòng 5 ký tự.
3. Copy link phòng gửi cho đối thủ. Ai mở link trước sẽ ngồi vào ghế còn trống.
4. Bấm quân của mình → các ô đi được sáng lên → bấm ô đích. Phong cấp sẽ hiện bảng chọn quân.

Ván cờ lưu trong SQLite nên đóng trình duyệt rồi mở lại vẫn chơi tiếp được, kể cả khi server khởi động lại.

## Mã mời hoạt động thế nào

| Thiết lập | Ý nghĩa |
|---|---|
| Số lượt dùng tối đa | Mỗi lần có người nhập tên và vào chơi tính là 1 lượt. `0` = không giới hạn |
| Hết hạn sau N ngày | Quá hạn thì mã ngừng nhận người mới **và** người đã dùng mã đó bị đăng xuất |
| Khoá / Mở | Khoá mã sẽ đá tất cả người đang dùng mã đó ra ngay lập tức (kể cả kết nối socket) |
| Xoá mã | Xoá luôn người chơi thuộc mã đó và các phòng của họ |

Mã dùng bảng chữ dễ đọc, không có `I`, `O`, `0`, `1` để khỏi đọc nhầm qua điện thoại.

## Cấu hình (`.env`)

| Biến | Mặc định | Ghi chú |
|---|---|---|
| `ADMIN_PASSWORD` | `admin123` | **Phải đổi** trước khi mở ra internet |
| `SESSION_SECRET` | ngẫu nhiên mỗi lần chạy | Đặt cố định để admin không bị đăng xuất khi restart |
| `PORT` | `3000` | |
| `DB_FILE` | `./data/chess.db` | File SQLite |
| `PUBLIC_URL` | — | Địa chỉ công khai, dùng để in link mời từ dòng lệnh |

## Đưa lên internet cho người thân chơi

Cách nhanh nhất là chạy trên một máy ở nhà rồi mở đường hầm (không cần cấu hình router):

```bash
npm start
npx localtunnel --port 3000        # hoặc: cloudflared tunnel --url http://localhost:3000
```

Nếu deploy lên VPS/Render/Fly.io: chạy sau reverse proxy có HTTPS, đặt `ADMIN_PASSWORD` và
`SESSION_SECRET`, và gắn ổ đĩa lưu trữ lâu dài cho thư mục `data/` (nếu không, khởi động lại là mất ván cờ).
Cookie phiên tự bật cờ `secure` khi `NODE_ENV=production`; nếu chạy production mà chỉ có HTTP thì đặt
`INSECURE_COOKIES=1`.

## Kiểm thử

```bash
npm test
```

Bộ kiểm thử tự bật server với file SQLite tạm rồi chạy hết kịch bản thật: đăng nhập admin, tạo mã,
giới hạn lượt dùng, hai người vào phòng + một khán giả, chặn nước đi sai luật / sai lượt, chiếu hết,
đấu lại đổi màu, xin hoà, đầu hàng, khoá mã đá người dùng ra.

## Cấu trúc

```
server/
  index.js      Express + Socket.IO, định tuyến trang, xử lý sự kiện phòng
  db.js         Toàn bộ schema SQLite và truy vấn
  auth.js       Token người chơi, phiên đăng nhập admin
  game.js       Luật cờ (chess.js), trạng thái phòng, hoà/đầu hàng/đấu lại
  routes/       API cho người chơi (api.js) và cho admin (admin.js)
public/
  index.html    Trang nhập mã mời
  lobby.html    Sảnh: tạo phòng, vào phòng, danh sách phòng
  room.html     Bàn cờ + chat
  admin.html    Trang quản trị
  js/board.js   Bàn cờ thuần DOM, bấm-chọn-bấm-đi (dùng tốt trên điện thoại)
test/e2e.mjs    Kiểm thử đầu-cuối
```

Server không tin nước đi từ client: mọi nước đều được kiểm tra lại bằng `chess.js` phía server, và
token của người chơi không bao giờ được gửi cho các client khác (chỉ gửi id công khai đã băm).
