# GAH cho Windows 11 x64

Giải nén [GAH-windows.zip](https://github.com/anbeoxxx/ghi-am-hop/releases/download/windows-latest/GAH-windows.zip), giữ các DLL cạnh GAH.exe. Mở lần đầu khi có mạng. Những lần sau có thể tìm GAH trong Start. Nếu thiếu, cài Microsoft Edge WebView2 Runtime.

Chạy `GAH.exe --mock` khi đã đóng phiên trước để thử giao diện. GAH tải GitHub Pages, dùng service worker của trang và lưu hồ sơ riêng ở `%LOCALAPPDATA%\GAH\WebView2`. Cài đặt và bản ghi trong Chrome không tự chuyển sang GAH.

Build bằng `dotnet build windows/GAH.csproj -c Release` với SDK và targeting pack .NET Framework 4.8. Workflow Windows đóng gói x64, kiểm tra bản giải nén và phát hành kèm SHA256. Icon PNG đa cỡ trong GAH.ico được render từ assets/icon/gah-icon.svg bằng resvg.

Trên máy thật, thử ghi, tạm dừng, thu nhỏ, mở lần hai, hủy đóng, dừng và tải TXT/audio. Thử chuyển màn hình khác DPI, rút màn hình và mở lại.

## Nguồn tiếng 1.2.0

Vỏ đặt thêm `window.gahCanSwitch=true` từ đầu trang, kể cả khi chưa mở danh sách. Mỗi lần quét gửi thêm `devices` gồm id MMDevice, n, isDefault, level và apps (tên các app có phiên phát đang hoạt động, không bị tắt riêng). Giao diện có thể gọi `await engine.setSource(id)` với mic, all, tên exe hoặc ID thiết bị Windows. Vỏ nhận `gah:device:<id>` và `gah:mic` để chuyển trực tiếp. Khi mất thiết bị, ưu tiên Teams, Zoom, Webex hoặc Discord đang có tiếng, giữ đầu ra thay thế qua khoảng lặng và trở về thiết bị đã chọn khi có lại. Nếu chưa có đầu ra thay thế thì gửi khung im lặng. Chỉ phát audioError khi lỗi kéo dài hơn hai giây.

Chạy `powershell.exe -NoProfile -File windows/switch-test.ps1` sau khi build Release để kiểm tra lệnh và lỗi mà không mở thiết bị.


Mỗi lần mở dùng mic. Chọn một app hoặc toàn bộ tiếng máy sẽ tắt mic. Có thể bật lại mic giữa buổi. Dùng tai nghe nếu cần tránh tiếng lặp. Mute và âm lượng 0 có thể ảnh hưởng khác nhau tùy thiết bị. Tắt riêng app trong Volume Mixer có thể làm mất tiếng thu.

WebView2 đặt `gahAudioVersion=1`. Trang chính gửi chuỗi `gah:watch`, `gah:hide`, `gah:app:<exe>`, `gah:all`, `gah:stop`. Host kiểm tra Internal() và danh sách exe đã trả về. Thông điệp về trang có apps (id, pid, n, icon PNG base64, level, muted), pcm (base64 s16le mono 16 kHz mỗi 100 ms) hoặc audioError. Trường endpoint báo tên thiết bị khi chuyển nguồn và chuỗi rỗng khi ngừng bắt theo thiết bị. Khi chuyển trang, host hủy thu và xóa danh sách đã cấp. Mic vẫn do WebView2 quản lý.

WASAPI bắt cây tiến trình, gồm mọi tab cùng cây. Khi có nhiều cây cùng tên, GAH ưu tiên cây đang phát. Nếu phiên có tiếng liên tục ít nhất 180 ms nhưng PCM theo cây vẫn ở mức nền, GAH chuyển sang thu mọi âm thanh trên thiết bị của phiên đến khi đổi nguồn hoặc dừng. Có thể mất đầu câu khi chuyển. Chế độ toàn máy trộn tất cả thiết bị phát đang kết nối, kể cả âm thanh từ GAH nếu có. Khi không truy cập được desktop, danh sách có thể gồm app chạy nền. Sau khi app đóng, worklet đệm im lặng và host tìm lại cùng tên exe. Khoảng mất tiếng không khôi phục được. Ghi cả hai nguồn chia đôi biên độ từng nguồn. GAH.exe tải Pages, nên bản thử cần web tương ứng để thấy nút.

### Kiểm tra

- Chạy `GAH.exe --list-apps apps.json` để xem app, PID, mức và trạng thái mute, không lấy tiêu đề cửa sổ.
- `GAH.exe --thu-tieng test.json` phát âm nhỏ 1 kHz ở tiến trình con. Đọc captured, rms, hz, ratio và sessionMuted. Tỷ lệ tính cả thời gian khởi tạo và chỉ đếm khúc hoàn chỉnh.
- `GAH.exe --thu-tieng-mute mute.json` giữ nguyên nếu loa đã tắt. Nếu chưa tắt, bỏ qua khi có phiên hoạt động. Khi thử có thay đổi, khôi phục trong finally và dùng luồng dự phòng sau 4,4 giây. Các lệnh xuất JSON chạy riêng, chờ tiến trình thoát trước khi đọc.
- Trình duyệt thử `?mock=1&nguon=1`, thêm `&sit=mute`, `&sit=gone` hoặc `&sit=quiet`. Chạy `node scripts/sources-smoke.cjs --shots` từ gốc để tạo sáu ảnh. CI chạy audio-smoke.ps1 trên WebView2 thu nhỏ với tín hiệu tổng hợp từ trang cục bộ. Không gọi dịch vụ phiên âm.
