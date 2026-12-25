# GAH cho Windows 11 x64

Giải nén [GAH-windows.zip](https://github.com/anbeoxxx/ghi-am-hop/releases/download/windows-latest/GAH-windows.zip), giữ các DLL cạnh GAH.exe. Mở lần đầu khi có mạng. Những lần sau có thể tìm GAH trong Start. Nếu thiếu, cài Microsoft Edge WebView2 Runtime.

Chạy `GAH.exe --mock` khi đã đóng phiên trước để thử giao diện. GAH tải GitHub Pages, dùng service worker của trang và lưu hồ sơ riêng ở `%LOCALAPPDATA%\GAH\WebView2`. Cài đặt và bản ghi trong Chrome không tự chuyển sang GAH.

Build bằng `dotnet build windows/GAH.csproj -c Release` với SDK và targeting pack .NET Framework 4.8. Workflow Windows đóng gói x64, kiểm tra bản giải nén và phát hành kèm SHA256. Icon PNG đa cỡ trong GAH.ico được render từ assets/icon/gah-icon.svg bằng resvg.

Trên máy thật, thử ghi, tạm dừng, thu nhỏ, mở lần hai, hủy đóng, dừng và tải TXT/audio. Thử chuyển màn hình khác DPI, rút màn hình và mở lại.
