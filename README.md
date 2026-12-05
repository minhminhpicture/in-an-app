# PhotoCCCD Studio (`in-an-app`)

Ứng dụng web thuần (100% xử lý trên trình duyệt, không gửi ảnh lên server) hỗ trợ tự nhận diện khung thẻ, kéo thẳng phối cảnh 2 mặt CCCD / GPLX, áp bộ lọc in ấn và sắp xếp bố cục chuẩn A4 / A5 để xuất PDF hoặc in trực tiếp.

## Chạy cục bộ

```bash
python3 -m http.server 4173 --bind 127.0.0.1
```

Mở trình duyệt tại `http://127.0.0.1:4173/`.

## Đẩy lên GitHub (`minhminhpicture/in-an-app`)

```bash
git push -u origin main
```

## Gắn vào domain `https://lnm.vn/in-an-app` trên Vercel

Vì `/in-an-app` là đường dẫn con (subpath) của `lnm.vn`:

1. Vào Vercel → Import repo `minhminhpicture/in-an-app` (Framework Preset: **Other**, không cần build step), thu được domain mặc định ví dụ `https://in-an-app.vercel.app`.
2. Trên project Vercel đang giữ domain `lnm.vn`, thêm cấu hình rewrite vào `vercel.json` (hoặc `next.config.*` nếu là Next.js):

```json
{
  "redirects": [
    {
      "source": "/in-an-app",
      "destination": "/in-an-app/",
      "permanent": false
    }
  ],
  "rewrites": [
    {
      "source": "/in-an-app/",
      "destination": "https://in-an-app.vercel.app/"
    },
    {
      "source": "/in-an-app/:path*",
      "destination": "https://in-an-app.vercel.app/:path*"
    }
  ]
}
```
