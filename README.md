# PhotoCCCD Studio (`in-an-lnm`)

Ứng dụng web thuần (100% xử lý trên trình duyệt, không gửi ảnh lên server) hỗ trợ tự nhận diện khung thẻ, kéo thẳng phối cảnh 2 mặt CCCD / GPLX, áp bộ lọc in ấn và sắp xếp bố cục chuẩn A4 / A5 để xuất PDF hoặc in trực tiếp.

## Chạy cục bộ

```bash
python3 -m http.server 4173 --bind 127.0.0.1
```

Mở trình duyệt tại `http://127.0.0.1:4173/`.

## Đẩy lên GitHub (`in-an-lnm`)

```bash
gh repo create in-an-lnm --private --source=. --remote=origin --push
```

(Hoặc đổi `--private` thành `--public` nếu muốn repo công khai.)

## Gắn vào domain `https://lnm.vn/in-an-app` trên Vercel

Vì `/in-an-app` là đường dẫn con (subpath) của `lnm.vn`:

1. Deploy repo `in-an-lnm` lên Vercel (Framework Preset: **Other**, không cần build step), thu được domain mặc định ví dụ `https://in-an-lnm.vercel.app`.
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
      "destination": "https://in-an-lnm.vercel.app/"
    },
    {
      "source": "/in-an-app/:path*",
      "destination": "https://in-an-lnm.vercel.app/:path*"
    }
  ]
}
```
