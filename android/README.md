# Ghi âm họp trên Galaxy Tab S11

## Build trên S14

Dùng Android Studio SDK Manager cài Android SDK Platform 37, Build Tools 36.0.0 và Platform Tools. Chấp nhận giấy phép. Dùng JBR 17 hoặc 21. AGP 9.2.0 có Kotlin tích hợp, wrapper tải Gradle 9.4.1. Lần đầu cần Internet.

Trong PowerShell tại thư mục android chạy

```powershell
$env:JAVA_HOME="C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"
.\gradlew.bat --version
.\gradlew.bat testDebugUnitTest assembleDebug
```

APK nằm ở `app\build\outputs\apk\debug\app-debug.apk`. Trên S11, bật Tùy chọn nhà phát triển và Gỡ lỗi USB, cắm cáp và xác nhận máy tính. Chạy

```powershell
& "$env:ANDROID_HOME\platform-tools\adb.exe" devices
& "$env:ANDROID_HOME\platform-tools\adb.exe" install -r app\build\outputs\apk\debug\app-debug.apk
```

## Sử dụng và kiểm tra

1. Nhạc trưởng bật Pages nguồn GitHub Actions trên S14. Chạy workflow Deploy recorder và kiểm tra https://anbeoxxx.github.io/ghi-am-hop/ . App cần mạng khi mở lần đầu. Cập nhật Android System WebView. Nhấn giữ vùng trống để đổi URL HTTPS, dùng đúng URL cuối cùng sau chuyển hướng. Chỉ chọn trang tin cậy vì trang có thể điều khiển mic và đọc cấu hình đã lưu cho chính nó.
2. Nhập URL Web App và mã trong Cài đặt. Khi bắt đầu ghi, app lưu cấu hình bằng EncryptedSharedPreferences. Cho phép micro và thông báo. Nếu Samsung hạn chế chạy nền, chọn Cài đặt → Ứng dụng → Ghi âm họp → Pin → Không hạn chế và bỏ app khỏi danh sách ngủ sâu.
3. Ghi thử, tắt màn hình, đổi ứng dụng, ngắt mạng rồi kết nối lại. Thử các nút trên thông báo, mở lại app để xem token và đồng hồ. Kiểm tra phát lại M4A, tên và hai bản TXT trên Drive. Test thêm mốc xoay 240 phút và tự dừng 300 phút. AAC thực tế tùy codec, app dừng sớm gần giới hạn kích thước hoặc thiếu chỗ.
4. Dành ít nhất 700 MB trống cho 5 giờ. PCM tạm dùng để gửi bù, xóa sau khi đóng luồng. Dừng khi offline có thể thiếu cuối bản live. Bản chuẩn dùng toàn bộ M4A. WorkManager tự thử lại khi có mạng. Mỗi phiên giữ audio.m4a, final.jsonl và live.txt trong files/<UUID> của app. Giao diện ghi khôi phục phiên gần nhất, Danh sách đọc các phiên đã lên Drive. Bản cục bộ tích lũy theo thời gian.
5. Không buộc dừng, gỡ app hoặc xóa dữ liệu khi chưa xác nhận Drive. Nếu hệ điều hành giết cả tiến trình trước khi đóng MediaMuxer, M4A có thể không phát được. Việc đóng riêng WebView không dừng service.
