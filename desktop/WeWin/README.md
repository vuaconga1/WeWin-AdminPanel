# WeWIN cho Windows

Ứng dụng dùng Microsoft Edge WebView2 để hiển thị WeWIN và Messenger trong cùng một cửa sổ. Cần Windows x64, .NET Desktop Runtime 8 và Microsoft Edge WebView2 Runtime.

## Sử dụng

1. Chạy máy chủ phát triển bằng `npm run dev` nếu chưa chạy. Mở `desktop/WeWin/bin/portable/WeWIN.exe`. Mặc định ứng dụng kết nối `http://localhost:3000/zalo?tab=messenger`.
2. Đăng nhập WeWIN bằng tài khoản có quyền `zalo.messenger`. Trong **Messenger → Cá nhân**, đăng nhập trên trang Facebook chính thức. Kiểm tra tên miền trên thanh công cụ. Bấm **Mở ngoài** nếu Facebook yêu cầu trình duyệt khác.
3. Dùng **←**, **→**, **Tải lại** và **Messenger** để điều hướng. Khi chuyển tab trong Chat, ứng dụng ẩn khung và giữ phiên. **Kết thúc phiên** mở lại hộp thư bằng hồ sơ riêng mới. Rời trang Chat, tải lại toàn bộ WeWIN hoặc đóng ứng dụng sẽ hủy khung cũ.
4. Sau khi triển khai bản web mới lên VPS, chạy `WeWIN.exe --production` để dùng `https://admin.wewin.edu.vn`. Bản localhost và bản production lưu hồ sơ WeWIN riêng.

Mục Fanpage dùng API sẵn có của WeWIN. Tài khoản cá nhân dùng hồ sơ InPrivate riêng. Ứng dụng chỉ cho phép điều hướng khung Messenger đến tên miền HTTPS của Facebook và Messenger. Liên kết HTTPS bên ngoài do người dùng bấm sẽ mở ở trình duyệt mặc định. Phiên ở trình duyệt ngoài độc lập với phiên InPrivate. Hoạt động bên trong Facebook không đặt lại bộ đếm không hoạt động của WeWIN.

## Biên dịch

Chạy từ thư mục gốc với .NET 8 SDK trên Windows.

```powershell
dotnet publish desktop/WeWin/WeWin.csproj -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=None -o desktop/WeWin/bin/portable
```

Chỉ cần tệp WeWIN.exe trên máy đã có các runtime nói trên. Bản biên dịch cục bộ chưa ký số.
