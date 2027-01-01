# GAH Thử trên S11

Chỉ ghi khi người dự họp đồng ý. Không có quyền mạng. Các tệp WAV chứa tiếng thật. Chỉ log số đo, trạng thái và lỗi. Đo lại ghi đè kết quả của cùng phép đo.

1. Cài `adb install -r gah-thu.apk`. Mở GAH Thử, cấp quyền mic, cho phép thông báo và bật dịch vụ GAH Thử trong Trợ năng. Nếu Android chặn dịch vụ do cài ngoài, xem mục cài đặt bị hạn chế trong thông tin ứng dụng.
2. Kết nối tai nghe, gọi Teams. Chạy `adb shell am start -n vn.stan.ghiamhop.thu/.Main --ez do true`, trở lại Teams. Theo dõi `adb logcat -s GAHThu:I`. A1 mặc định, A2 mic máy, A3 mic Bluetooth. Nghe lại sau khi kết thúc cuộc gọi. Tắt trợ năng sau khi thử.
3. Đo shell riêng khi không chạy A. Từ PowerShell tại gốc kho, chạy `./android-thu/do-s11.ps1 -Adb adb.exe -Apk ./gah-thu.apk -OutputDir C:/Temp/GAHThu-S11` với thư mục trống nằm ngoài kho công khai hoặc thay đường dẫn bằng một thư mục riêng. Script cài lại APK, đo, kéo kết quả rồi dọn thư mục tạm sau khi kéo thành công. Nếu cáp ngắt, kết nối lại và kéo thủ công trước lần chạy kế tiếp.
4. Mỗi lượt S có RA và MIC. S1 VOICE_COMMUNICATION, S2 VOICE_RECOGNITION, S3 MIC, S4 VOICE_RECOGNITION mic máy, S5 VOICE_COMMUNICATION mic Bluetooth. Không ép chuyển thiết bị liên lạc. So sánh preferred với routedDevice. Dấu ? nghĩa là hệ thống không trả thông tin. -Infinity dBFS với n dương là im lặng số. Không có mẫu là lỗi hoặc chưa nhận dữ liệu.
5. Mỗi lượt 15 giây, lần lượt để đầu kia nói riêng, An nói riêng, cả hai nói cùng lúc, mỗi đoạn 5 giây. Ghi nhận tai nghe còn kêu và nhờ đầu kia xác nhận nghe An. Kiểm tra WAV độc lập để loại trừ xuyên âm. Mức RMS riêng lẻ không chứng minh nguồn tiếng.

Mã tự viết, tham khảo [scrcpy](https://github.com/Genymobile/scrcpy) (Apache 2.0) và [myna-call-recorder](https://github.com/joroizin/myna-call-recorder) (MIT). Các API ẩn phụ thuộc firmware. Chạy shell trực tiếp bằng app_process, không chạy nền. Khi dừng bình thường hoặc có ngoại lệ, chương trình đóng AudioRecord và hủy AudioPolicy. Nếu Android kết thúc cưỡng bức tiến trình, hệ thống thu hồi theo vòng đời Binder. WAV bị ngắt đột ngột có thể thiếu độ dài ở đầu tệp.
